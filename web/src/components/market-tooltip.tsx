import { useLayoutEffect, useRef } from "react"
import { createPortal } from "react-dom"
import { dateLabel } from "@/lib/job-display"

export type Preview = { date: string; anchor: HTMLButtonElement }

export function MarketTooltip({ preview, count, close }: {
  preview: Preview
  count: number
  close: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = box.current
    if (!node) return
    const { anchor } = preview
    const position = () => {
      const rect = anchor.getBoundingClientRect()
      const { width, height } = node.getBoundingClientRect()
      const left = rect.right + width + 20 < innerWidth ? rect.right + 10 : rect.left - width - 10
      const top = innerWidth < 640
        ? rect.top > height + 12 ? rect.top - height - 8 : rect.bottom + 8
        : rect.top + (rect.height - height) / 2
      node.style.left = Math.max(8, Math.min(left, innerWidth - width - 8)) + "px"
      node.style.top = Math.max(8, Math.min(top, innerHeight - height - 8)) + "px"
    }
    const outside = (event: PointerEvent) => {
      if (!anchor.contains(event.target as Node)) close()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close()
    }
    position()
    window.addEventListener("resize", position)
    window.addEventListener("scroll", position, true)
    document.addEventListener("pointerdown", outside)
    document.addEventListener("keydown", escape)
    return () => {
      window.removeEventListener("resize", position)
      window.removeEventListener("scroll", position, true)
      document.removeEventListener("pointerdown", outside)
      document.removeEventListener("keydown", escape)
    }
  }, [preview, close, count])

  return createPortal(
    <div className="market-tooltip" role="tooltip" id="market-tooltip" ref={box}>
      <strong>{dateLabel(preview.date, { month: "long", day: "numeric", year: "numeric" })}</strong>
      <p>{count.toLocaleString("en-US")} {count === 1 ? "posting" : "postings"}</p>
    </div>, document.body,
  )
}
