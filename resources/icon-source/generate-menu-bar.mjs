import { readFileSync, writeFileSync } from 'node:fs'
import {
  cropImage,
  decodePng,
  encodePng,
  findOpaqueBounds,
  resizeImage
} from '../../config/scripts/desktop-distribution/windows/trim-windows-icon-source.mjs'

const icon = decodePng(readFileSync(new URL('./loom.png', import.meta.url)))
const bounds = findOpaqueBounds(icon, 128)
if (!bounds) {
  throw new Error('Missing Loom icon artwork')
}

const mask = cropImage(icon, bounds)
// The menu bar tints alpha only. Cut the light L out of the dark tile and discard the shadow.
for (let i = 0; i < mask.data.length; i += 4) {
  const opaque = mask.data[i + 3] >= 128 && mask.data[i + 1] < 128
  mask.data.fill(0, i, i + 3)
  mask.data[i + 3] = opaque ? 255 : 0
}

for (const scale of [1, 2]) {
  const size = 18 * scale
  const suffix = scale === 1 ? '' : '@2x'
  const target = new URL(`../tray/loom-menu-barTemplate${suffix}.png`, import.meta.url)
  writeFileSync(target, encodePng(resizeImage(mask, size, size)))
}
