// Local, deterministic replay of the VS13 Kia subset. Requires the dev server
// on 127.0.0.1:8080 and the seven prepared clips described in docs/validacion.md.
import { resolve } from "node:path";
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

async function replay(page, speed, meters) {
  await page.locator("input").setInputFiles(resolve(folder, `${speed}.mp4`));
  const frames = await page.evaluate(async () => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(document.querySelector("input").files[0]);
    const worker = new Worker("/src/lib/speed/vehicle.worker.ts", { type: "module" });
    function receive() {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Detector timeout")), 30000);
        worker.onmessage = ({ data }) => {
          clearTimeout(timer);
          if (data.type === "error") reject(new Error("Detector failed"));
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
      for (let i = 90; i < 180; i += 2) {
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
  });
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
  const seed = await replay(page, reference, 10);
  if (!seed) throw new Error("No se pudo calibrar con el video de referencia.");
  const meters = (seed.seconds * reference) / 3.6;
  const errors = [];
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
  console.log(`Cobertura: ${errors.length}/${trials.length}`);
  if (errors.length) {
    const mean = errors.reduce((a, b) => a + b, 0) / errors.length;
    console.log(`Error absoluto medio: ${mean.toFixed(2)} km/h`);
    console.log(`Error absoluto máximo: ${Math.max(...errors).toFixed(2)} km/h`);
  }
  if (errors.length !== trials.length) process.exitCode = 1;
} finally {
  await browser.close();
}
