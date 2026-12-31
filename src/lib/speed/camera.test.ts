import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cameraErrorMessage, coverCrop } from "./camera.ts";

describe("cameraErrorMessage", () => {
  it("maps permission denial", () => {
    const err = new Error("denied");
    err.name = "NotAllowedError";
    const msg = cameraErrorMessage(err);
    assert.match(msg, /cámara/i);
    assert.match(msg, /Ajustes|Safari/i);
  });

  it("maps busy camera", () => {
    const err = new Error("busy");
    err.name = "NotReadableError";
    assert.match(cameraErrorMessage(err), /ocupada/i);
  });

  it("maps missing camera", () => {
    const err = new Error("none");
    err.name = "NotFoundError";
    assert.match(cameraErrorMessage(err), /cámara/i);
  });

  it("maps insecure context", () => {
    const err = new Error("https");
    err.name = "SecurityError";
    assert.match(cameraErrorMessage(err), /HTTPS|segura/i);
  });
});

describe("coverCrop", () => {
  it("keeps the portrait overlay and capture on the same visible landscape pixels", () => {
    assert.deepEqual(coverCrop(1280, 720, 360, 720), { x: 460, y: 0, w: 360, h: 720 });
  });
  it("centers a tall video in a landscape window", () => {
    assert.deepEqual(coverCrop(720, 1280, 720, 360), { x: 0, y: 460, w: 720, h: 360 });
  });
});
