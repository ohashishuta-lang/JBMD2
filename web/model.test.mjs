import assert from "node:assert/strict";
import { test } from "node:test";
import { Box3, PerspectiveCamera, Vector3 } from "three";
import { craft, sizeCraft } from "./model.ts";

// Measure the full model (including plume) via camera projection, independently
// of the sizes and bounds used by the renderer. The axis is parallel to screen.
function displayed(width, height, distance, active, follow, globe = false) {
  const cam = new PerspectiveCamera(
    globe ? 36 : 35,
    width / height,
    0.001,
    320,
  );
  cam.position.set(distance, 0, 0);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  const model = craft("#ffffff");
  sizeCraft(model, cam, height, active, follow, globe ? 0.014 : 1.4);
  const box = new Box3().setFromObject(model);
  const top = new Vector3(0, box.max.y, 0).project(cam);
  const bottom = new Vector3(0, box.min.y, 0).project(cam);
  return ((top.y - bottom.y) * height) / 2;
}

test("overview fits the same screen budget across camera distances and both views", () => {
  for (const [distance, globe] of [
    [12, false],
    [85, false],
    [0.1, true],
    [0.8, true],
  ]) {
    for (const active of [true, false]) {
      const pixels = displayed(886, 652, distance, active, false, globe);
      assert(Math.abs(pixels - (active ? 21 : 18)) < 0.01);
    }
  }
});

test("following enlarges only the selected model and respects narrow displays", () => {
  for (const [width, height] of [
    [390, 363],
    [886, 652],
    [2160, 1440],
  ]) {
    for (const [d, globe] of [
      [18, false],
      [0.15, true],
    ]) {
      const target = displayed(width, height, d, true, true, globe);
      const other = displayed(width, height, d, false, true, globe);
      assert(target > 39 && target <= 84.01);
      assert(other > 13 && other <= 18.01);
      assert.equal(other, displayed(width, height, d, false, false, globe));
    }
  }
});

test("zooming out to the whole globe also limits world size", () => {
  const pixels = displayed(886, 652, 3.55, true, false, true);
  assert(pixels > 0 && pixels < 10);
});
