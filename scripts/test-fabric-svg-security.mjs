import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

// Run against the exact vendor source compiled by Vite, rather than the old dist.
const fabric = await import(pathToFileURL(process.argv[2]));
const payload = '\"><svg onload=alert(1)>';
const escaped = '&quot;&gt;&lt;svg onload=alert(1)&gt;';
const normal = new fabric.Rect({ id: 'safe-id', width: 10, height: 20 });
assert.ok(normal.toSVG().includes('id="safe-id"'));
const rectangle = new fabric.Rect({ id: payload, width: 10, height: 20 });
assert.ok(rectangle.toSVG().includes(`id="${escaped}"`));
assert.ok(!rectangle.toSVG().includes('<svg onload'));
const gradient = new fabric.Gradient({ id: payload, type: 'linear',
  coords: { x1: 0, y1: 0, x2: 10, y2: 10 }, colorStops: [{ offset: 0, color: 'red' }] });
assert.ok(gradient.toSVG(normal).includes(escaped));
assert.ok(!gradient.toSVG(normal).includes('<svg onload'));
const maliciousStop = new fabric.Gradient({ type: 'linear',
  coords: { x1: 0, y1: 0, x2: 10, y2: 10 }, colorStops: [{ offset: 0, color: payload, opacity: payload }] });
assert.ok(maliciousStop.toSVG(normal).includes(escaped));
assert.ok(!maliciousStop.toSVG(normal).includes('<svg onload'));
const pattern = new fabric.Pattern({ id: payload, source: { src: payload, width: 10, height: 10 } });
assert.ok(pattern.toSVG(normal).includes(`xlink:href="${escaped}"`));
assert.ok(!pattern.toSVG(normal).includes('<svg onload'));
const image = Object.create(fabric.FabricImage.prototype);
Object.assign(image, { _element: { width: 10, height: 10 }, width: 10, height: 10, cropX: 0, cropY: 0, stroke: null,
  hasCrop: () => false, getSrc: () => payload, getSvgSrc: () => payload });
assert.ok(image._toSVG().join('').includes(`xlink:href="${escaped}"`));
console.log('Fabric v6: benign SVG preserved; id, gradient, pattern and image injection escaped');
