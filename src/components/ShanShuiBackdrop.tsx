import { useState } from 'react'
import './ShanShuiBackdrop.css'

// Landscapes pre-rendered from Shan Shui Infinite (see scripts/render-shanshui.mjs),
// one picked at random per page load.
const VARIANTS = 6

export function ShanShuiBackdrop() {
  const [src] = useState(() => `/bg/shanshui-${1 + Math.floor(Math.random() * VARIANTS)}.webp`)

  return (
    <div className="shanshui-backdrop" aria-hidden="true">
      <img src={src} alt="" decoding="async" />
    </div>
  )
}
