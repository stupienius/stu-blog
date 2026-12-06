import { useEffect, useState } from 'react'
import { DEFAULT_FACE_TUNING, type BuddhaInk, type CameraFrame, type FaceTuning } from './BuddhaInk'
import './BuddhaTuner.css'

/**
 * Dev-only panel (open the homepage with ?tune) for placing the lips and the nose by hand.
 * Values are kept in localStorage while tuning; "複製數值" copies them as code for
 * DEFAULT_FACE_TUNING in BuddhaInk.ts.
 */

// bump when the meaning of a field changes, so stale stored values don't override new defaults
const STORE_KEY = 'buddha-face-tuning-v2'

type Field = { key: keyof FaceTuning; label: string; min: number; max: number; step: number }

const GROUPS: { title: string; fields: Field[] }[] = [
  {
    title: '嘴巴',
    fields: [
      { key: 'mouthX', label: '左右 X', min: -0.04, max: 0.04, step: 0.0005 },
      { key: 'mouthY', label: '上下 Y（唇縫）', min: 0.84, max: 1.0, step: 0.0005 },
      { key: 'mouthZ', label: '前後 Z', min: -0.05, max: 0.05, step: 0.001 },
      { key: 'mouthHalfWidth', label: '半寬', min: 0.005, max: 0.04, step: 0.0005 },
      { key: 'lipTop', label: '上唇高度', min: 0.05, max: 0.9, step: 0.01 },
      { key: 'lipBottom', label: '下唇高度', min: 0.1, max: 1.3, step: 0.01 },
      { key: 'lipShade', label: '灰色濃度', min: 0, max: 0.6, step: 0.01 },
    ],
  },
  {
    title: '鼻子',
    fields: [
      { key: 'noseX', label: '左右 X', min: -0.04, max: 0.04, step: 0.0005 },
      { key: 'noseY', label: '上下 Y（鼻尖）', min: 0.84, max: 1.05, step: 0.0005 },
      { key: 'noseZ', label: '前後 Z', min: -0.05, max: 0.05, step: 0.001 },
      { key: 'noseRadius', label: '鼻翼淡化（藍圈）', min: 0.01, max: 0.08, step: 0.001 },
      { key: 'nostrilRadius', label: '鼻底範圍（紫圈）', min: 0.005, max: 0.06, step: 0.001 },
      { key: 'nostrilShade', label: '鼻底濃度', min: 0, max: 2, step: 0.05 },
    ],
  },
]

const FRAMES: { value: CameraFrame; label: string }[] = [
  { value: 'face', label: '臉部' },
  { value: 'head', label: '頭部' },
  { value: 'full', label: '全身' },
]

function loadStored(): FaceTuning {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (raw) return { ...DEFAULT_FACE_TUNING, ...JSON.parse(raw) }
  } catch {
    /* private mode or bad JSON: start from the defaults */
  }
  return { ...DEFAULT_FACE_TUNING }
}

function asCode(t: FaceTuning) {
  const lines = (Object.keys(DEFAULT_FACE_TUNING) as (keyof FaceTuning)[]).map((k) => `  ${k}: ${+t[k].toFixed(4)},`)
  return `export const DEFAULT_FACE_TUNING: FaceTuning = {\n${lines.join('\n')}\n}`
}

export default function BuddhaTuner({ ink }: { ink: BuddhaInk }) {
  const [tuning, setTuning] = useState<FaceTuning>(loadStored)
  const [overlay, setOverlay] = useState(true)
  const [follow, setFollow] = useState(false)
  const [frame, setFrame] = useState<CameraFrame>('face')
  const [open, setOpen] = useState(true)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    ink.setFaceTuning(tuning)
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(tuning))
    } catch {
      /* not persisted; fine while tuning */
    }
  }, [ink, tuning])
  useEffect(() => ink.setOverlay(overlay), [ink, overlay])
  useEffect(() => ink.setFollowPointer(follow), [ink, follow])
  useEffect(() => ink.setFrame(frame), [ink, frame])
  // leave the statue as it was when the panel goes away
  useEffect(
    () => () => {
      ink.setOverlay(false)
      ink.setFollowPointer(true)
      ink.setFrame('full')
    },
    [ink],
  )

  const set = (key: keyof FaceTuning, value: number) => {
    if (Number.isFinite(value)) setTuning((t) => ({ ...t, [key]: value }))
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(asCode(tuning))
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  if (!open) {
    return (
      <button type="button" className="buddha-tuner__reopen" onClick={() => setOpen(true)}>
        調整
      </button>
    )
  }

  return (
    <aside className="buddha-tuner" onPointerMove={(e) => e.stopPropagation()}>
      <header className="buddha-tuner__head">
        <strong>臉部調整</strong>
        <button type="button" onClick={() => setOpen(false)} aria-label="收起">×</button>
      </header>

      <div className="buddha-tuner__row">
        {FRAMES.map((f) => (
          <button
            key={f.value}
            type="button"
            className={frame === f.value ? 'is-on' : ''}
            onClick={() => setFrame(f.value)}
          >
            {f.label}
          </button>
        ))}
      </div>
      <label className="buddha-tuner__check">
        <input type="checkbox" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} />
        顯示藍色範圍
      </label>
      <label className="buddha-tuner__check">
        <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
        跟著滑鼠轉動
      </label>

      {GROUPS.map((g) => (
        <fieldset key={g.title}>
          <legend>{g.title}</legend>
          {g.fields.map((f) => (
            <div key={f.key} className="buddha-tuner__field">
              <span>{f.label}</span>
              <input
                type="range"
                min={f.min}
                max={f.max}
                step={f.step}
                value={tuning[f.key]}
                onChange={(e) => set(f.key, e.target.valueAsNumber)}
              />
              <input
                type="number"
                min={f.min}
                max={f.max}
                step={f.step}
                value={+tuning[f.key].toFixed(4)}
                onChange={(e) => set(f.key, e.target.valueAsNumber)}
              />
            </div>
          ))}
        </fieldset>
      ))}

      <div className="buddha-tuner__row">
        <button type="button" onClick={() => setTuning({ ...DEFAULT_FACE_TUNING })}>重設</button>
        <button type="button" onClick={copy}>{copied ? '已複製' : '複製數值'}</button>
      </div>
      <pre className="buddha-tuner__code">{asCode(tuning)}</pre>
    </aside>
  )
}
