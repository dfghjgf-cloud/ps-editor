'use client'

/**
 * ParagraphPanel.tsx — 段落面板（对照 spec/panels.md：对齐 / 段落宽度 / 点文本↔段落文本）
 */
import { useEditor } from '@/lib/editor/store'
import { AlignLeft, AlignCenter, AlignRight, Replace } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { TextLayer } from '@/lib/editor/types'

export function ParagraphPanel() {
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId) ?? null)
  const updateTextEdit = useEditor(s => s.updateTextEdit)
  const commitAdjust = useEditor(s => s.commitAdjustParams)
  const convertTextMode = useEditor(s => s.convertTextMode)
  const activeLayerId = doc?.activeLayerId ?? null
  const layer = doc?.layers.find(l => l.id === activeLayerId)
  const textLayer: TextLayer | null = layer && layer.kind === 'text' ? layer : null

  if (!doc) return <div className="p-3 text-[11px] text-neutral-500">无文档</div>
  if (!textLayer) return <div className="p-3 text-[11px] text-neutral-500">选中文字图层后可设置段落属性</div>

  const setAlign = (align: 'left' | 'center' | 'right'): void => {
    updateTextEdit(textLayer.id, { align })
    commitAdjust(textLayer.id)
  }

  return (
    <div className="p-2.5 flex flex-col gap-2" data-testid="paragraph-panel">
      <div className="flex items-center gap-1">
        <span className="text-[10px] text-neutral-400 w-12">对齐</span>
        {([
          ['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight],
        ] as const).map(([mode, Icon]) => (
          <button
            key={mode}
            type="button"
            className={cn('size-6 flex items-center justify-center rounded', textLayer.align === mode ? 'bg-neutral-600 text-white' : 'text-neutral-400 hover:bg-neutral-700')}
            onClick={() => setAlign(mode)}
            aria-label={`对齐 ${mode}`}
          >
            <Icon size={13} />
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-neutral-400 w-12">段落宽</span>
        <Input
          type="number"
          value={textLayer.boxW}
          min={20}
          max={2000}
          disabled={!textLayer.paragraph}
          onChange={e => updateTextEdit(textLayer.id, { boxW: Math.max(20, Math.min(2000, Number(e.target.value))) })}
          onBlur={() => commitAdjust(textLayer.id)}
          className="h-6 w-20 text-[11px] bg-neutral-800 border-neutral-700 px-1"
        />
        <span className="text-[10px] text-neutral-500">px</span>
      </div>
      <Button
        variant="outline" size="sm"
        className="h-6 text-[11px] border-neutral-600 self-start"
        onClick={() => convertTextMode()}
      >
        <Replace size={12} className="mr-1" />
        {textLayer.paragraph ? '转换为点文本' : '转换为段落文本'}
      </Button>
    </div>
  )
}
