/** Dev-only: syntax-parse every GLSL shader body in fire.ts and vfx.ts (no GPU needed). */
import { parser } from "@shaderfrog/glsl-parser";
import { FireFX } from "../src/render/fire";
import { Vfx } from "../src/render/vfx";
import * as THREE from "three";

const collect = (group: THREE.Group) => {
  const out: { name: string; stage: string; src: string }[] = [];
  group.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!m) return;
    for (const mat of Array.isArray(m) ? m : [m]) {
      const s = mat as THREE.ShaderMaterial;
      if (s.vertexShader) out.push({ name: s.name || (o as THREE.Mesh).type, stage: "vert", src: s.vertexShader });
      if (s.fragmentShader) out.push({ name: s.name || (o as THREE.Mesh).type, stage: "frag", src: s.fragmentShader });
    }
  });
  return out;
};

let bad = 0;
for (const [label, group] of [
  ["fire", new FireFX().group],
  ["vfx", new Vfx().group],
] as [string, THREE.Group][]) {
  for (const s of collect(group)) {
    // emulate three's auto-injected declarations so identifiers resolve the same way the GPU sees them
    const prefix =
      s.stage === "vert"
        ? "precision highp float;\nuniform mat4 modelMatrix, modelViewMatrix, projectionMatrix, viewMatrix;\nuniform mat3 normalMatrix;\nuniform vec3 cameraPosition;\nattribute vec3 position, normal;\nattribute vec2 uv;\n"
        : "precision highp float;\nuniform mat4 viewMatrix;\nuniform vec3 cameraPosition;\n";
    try {
      parser.parse(prefix + s.src, { quiet: true });
      console.log(`OK   ${label} ${s.name} ${s.stage}`);
    } catch (e) {
      bad++;
      console.log(`FAIL ${label} ${s.name} ${s.stage}: ${(e as Error).message.slice(0, 400)}`);
    }
  }
}
process.exit(bad ? 1 : 0);
