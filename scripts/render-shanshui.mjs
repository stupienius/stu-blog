// Exports a long landscape strip from Shan Shui Infinite (https://github.com/LingDong-/shan-shui-inf, MIT, Lingdong Huang)
// as an SVG, by running its generator scripts in a Node VM with a stubbed DOM.
//
//   curl -sLo shanshui.html https://raw.githubusercontent.com/LingDong-/shan-shui-inf/master/index.html
//   node scripts/render-shanshui.mjs shanshui.html <seed> 2400 strip.svg
//
// Current images public/bg/shanshui-1..6.webp use seeds 101, 1597, 233, 4181, 610, 987.
// The SVG is 5-20 MB, so rasterise it (headless Chromium screenshot of an <img> at 3086x900),
// then: convert strip.png -quality 72 -define webp:method=6 public/bg/shanshui-N.webp
// and bump VARIANTS in src/components/ShanShuiBackdrop.tsx if you add one.
import fs from 'node:fs'
import vm from 'node:vm'
const [src, seed, width, out] = process.argv.slice(2)
const html = fs.readFileSync(src, 'utf8')
const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)]
  .filter(m => !/id="(UI|downloader)"/.test(m[1]) && !/src=/.test(m[1]))
  .map(m => m[2])
const noop = () => {}
const el = () => ({ style: {}, setAttribute: noop, appendChild: noop, getContext: () => null, innerHTML: '' })
const ctx = {
  console: { log: noop, warn: noop, error: console.error },
  window: { location: { href: 'x?seed=' + seed }, btoa: s => Buffer.from(s).toString('base64') },
  document: { addEventListener: noop, getElementById: el, createElement: el, body: el() },
  setTimeout: noop, Date, Math, JSON, parseFloat, parseInt, isNaN,
}
ctx.self = ctx
vm.createContext(ctx)
let i = 0
for (const s of scripts) {
  try { vm.runInContext(s, ctx, { filename: 'script' + i++ }) } catch (e) { console.error('script', i - 1, e.message) }
}
const W = +width
vm.runInContext(`MEM.windy=800; chunkloader(0, ${W}); chunkrender(0, ${W});`, ctx)
const H = 700
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${ctx.MEM.canv}</svg>`
fs.writeFileSync(out, svg)
console.log('bytes', svg.length, 'chunks', ctx.MEM.chunks.length)
