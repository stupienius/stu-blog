/** Attribution for the Buddha model (CC BY 4.0): shown wherever the forest scene is. */
export function ModelCredit({ className }: { className?: string }) {
  return (
    <p className={className}>
      3D 模型改作自〈
      <a href="https://sketchfab.com/3d-models/buddha-73d81e66558c4fceb23ffa57f5644cd4" target="_blank" rel="noreferrer">Buddha</a>
      〉，作者{' '}
      <a href="https://sketchfab.com/Diana123456" target="_blank" rel="noreferrer">Diana Liu</a>
      ，依{' '}
      <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>
      {' '}授權使用；已加上蓮花座、減面並改以流動光線繪製。
    </p>
  )
}
