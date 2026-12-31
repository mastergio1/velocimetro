// Replay with a fixed sampling interval. See docs/validacion.md for the
// calibrated Kia subset and the separate --auto evaluation clips.
import { resolve } from "node:path";
import { AutoMeter } from "../src/lib/speed/automatic.ts";
import { chromium } from "playwright";
import { SectionMeter, calibrate } from "../src/lib/speed/section.ts";

const folder = process.argv[2];
if (!folder) throw new Error("Indica el directorio de los MP4 preparados de VS13.");
const reference = 89;
const trials = [86, 91, 93, 96, 98, 100];
const gates = [
  { x: 0.24, y: 0.3 },
  { x: 0.24, y: 0.93 },
  { x: 0.51, y: 0.3 },
  { x: 0.51, y: 0.93 },
];

async function detect(page, basename, first, end) {
  await page.locator("input").setInputFiles(resolve(folder, `${basename}.mp4`));
  return page.evaluate(
    async ({ first, end }) => {
      const video = document.createElement("video");
      const url = URL.createObjectURL(document.querySelector("input").files[0]);
      const worker = new Worker("/src/lib/speed/vehicle.worker.ts", { type: "module" });
      function receive() {
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("Detector timeout")), 30000);
          worker.onmessage = ({ data }) => {
            clearTimeout(timer);
            if (data.type === "main")
              reject(new Error("Benchmark requires WebGL2 in workers. Try Chromium."));
            else if (data.type === "error") reject(new Error("Detector failed"));
            else resolve(data);
          };
          worker.onerror = (event) => reject(new Error(event.message));
        });
      }
      try {
        const ready = receive();
        await new Promise((resolve, reject) => {
          video.onloadeddata = resolve;
          video.onerror = () => reject(new Error("Check H.264 support"));
          video.src = url;
        });
        await ready;
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        canvas.width = 640;
        canvas.height = 360;
        const frames = [];
        // The prepared files have a constant frame rate of 30000 / 1001.
        // Seek slightly inside each frame to avoid rounding to its predecessor.
        for (let i = first; i < end; i += 2) {
          await new Promise((resolve) => {
            video.onseeked = resolve;
            video.currentTime = ((i + 0.2) * 1001) / 30000;
          });
          ctx.drawImage(video, 0, 0, 640, 360);
          const frame = await createImageBitmap(canvas);
          const result = receive();
          worker.postMessage({ frame, time: (i * 1001) / 30 }, [frame]);
          frames.push(await result);
        }
        return frames;
      } finally {
        worker.terminate();
        URL.revokeObjectURL(url);
      }
    },
    { first, end },
  );
}

async function replay(page, speed, meters) {
  const frames = await detect(page, speed, 90, 180);
  const meter = new SectionMeter(calibrate(gates, meters));
  const passes = frames.flatMap(({ vehicles, time }) => meter.push(vehicles, time).passages);
  if (passes.length !== 1) return null;
  return passes[0];
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  const url = "http://127.0.0.1:8080/benchmark-vs13";
  await page.route(url, (route) =>
    route.fulfill({ contentType: "text/html", body: '<input type="file">' }),
  );
  await page.goto(url);
  const errors = [];
  let count = 0;
  if (process.argv.includes("--auto")) {
    const examples = {
      Mazda3: [40, 60, 79, 99],
      Peugeot208: [40, 60, 82, 96],
      VWPassat: [40, 60, 80, 100],
    };
    for (const [car, speeds] of Object.entries(examples)) {
      for (const speed of speeds) {
        count++;
        const name = `${car}_${speed}`;
        const frames = await detect(page, name, 0, 300);
        const meter = new AutoMeter(640, 360);
        const latest = new Map();
        for (const { vehicles, time } of frames) {
          const { reading } = meter.push(vehicles, time);
          if (reading) latest.set(reading.id, reading);
        }
        if (latest.size !== 1) {
          console.log(name, "sin lectura única", latest.size);
          continue;
        }
        const last = [...latest.values()][0];
        const kmh = last.speedMps * 3.6;
        console.log(name, kmh.toFixed(2), last.view, last.samples);
        errors.push(Math.abs(kmh - speed));
      }
    }
  } else {
    count = trials.length;
    const seed = await replay(page, reference, 10);
    if (!seed) throw new Error("No se pudo calibrar con el video de referencia.");
    const meters = (seed.seconds * reference) / 3.6;
    console.log(`Escala estimada con la pasada de ${reference} km/h: ${meters.toFixed(3)} m`);
    for (const speed of trials) {
      const pass = await replay(page, speed, meters);
      if (!pass) {
        console.log(speed, "sin lectura única");
        continue;
      }
      const kmh = pass.speedMps * 3.6;
      console.log(speed, kmh.toFixed(2), `${pass.samples} observaciones`);
      errors.push(Math.abs(kmh - speed));
    }
  }
  console.log(`Cobertura: ${errors.length}/${count}`);
  if (errors.length) {
    const mean = errors.reduce((a, b) => a + b, 0) / errors.length;
    console.log(`Error absoluto medio: ${mean.toFixed(2)} km/h`);
    console.log(`Error absoluto máximo: ${Math.max(...errors).toFixed(2)} km/h`);
  }
  if (errors.length !== count) process.exitCode = 1;
} finally {
  await browser.close();
}
