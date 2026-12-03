'use client'

/**
 * ToolPresetsPanel.tsx — 工具预设面板（保存/应用当前工具与选项栏参数）
 */
import { useRef, useState } from 'react'
import { useEditor } from '@/lib/editor/store'
import { TOOLS } from '@/lib/editor/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Trash2, Save, Download, Upload } from 'lucide-react'

export function ToolPresetsPanel() {
  const presets = useEditor(s => s.toolPresets)
  const saveToolPreset = useEditor(s => s.saveToolPreset)
  const applyToolPreset = useEditor(s => s.applyToolPreset)
  const tool = useEditor(s => s.tool)
  const [name, setName] = useState('')
  const importInputRef = useRef<HTMLInputElement>(null)
  const exportToolPresets = useEditor(s => s.exportToolPresets)
  const importToolPresets = useEditor(s => s.importToolPresets)

  const meta = TOOLS.find(t => t.id === tool)

  return (
    <div className="flex flex-col" data-testid="presets-panel">
      <div className="p-2 flex items-center gap-1.5 border-b border-neutral-800">
        <Input
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder={`${meta?.label ?? '工具'} 预设名`}
          className="h-6 flex-1 text-[11px] bg-neutral-800 border-neutral-700 px-1.5"
        />
        <Button variant="ghost" size="sm" className="h-6 w-6 p-0" title="存储当前工具预设" aria-label="存储当前工具预设" onClick={() => { saveToolPreset(name); setName('') }}>
          <Save size={13} />
        </Button>
        <Button variant="ghost" size="sm" className="h-6 w-6 p-0" title="导出全部工具预设" aria-label="导出工具预设" onClick={() => exportToolPresets()}>
          <Download size={13} />
        </Button>
        <Button variant="ghost" size="sm" className="h-6 w-6 p-0" title="导入工具预设" aria-label="导入工具预设" onClick={() => importInputRef.current?.click()}>
          <Upload size={13} />
        </Button>
        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={e => {
            const f = e.target.files?.[0]
            if (f) void f.text().then(t => importToolPresets(t))
            e.target.value = ''
          }}
        />
      </div>
      <div className="max-h-[160px] overflow-y-auto">
        {presets.length === 0 && (
          <div className="px-3 py-2 text-[11px] text-neutral-600">暂无工具预设 — 调好当前工具后点击保存</div>
        )}
        {presets.map(p => {
          const pm = TOOLS.find(t => t.id === p.tool)
          return (
            <div key={p.id} className="group flex items-center gap-2 px-3 py-1 text-[12px] text-neutral-300 hover:bg-neutral-700/40">
              <button type="button" className="flex-1 text-left truncate" onClick={() => applyToolPreset(p.id)} title="应用预设">
                {p.name}
                <span className="text-[10px] text-neutral-500 ml-2">{pm?.label}</span>
              </button>
              <DeletePresetButton id={p.id} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

function DeletePresetButton({ id }: { id: string }) {
  return (
    <button
      type="button"
      className="opacity-0 group-hover:opacity-100 text-neutral-500 hover:text-red-400"
      title="删除预设"
      onClick={() => {
        const st = useEditor.getState()
        useEditor.setState({ toolPresets: st.toolPresets.filter(x => x.id !== id) })
      }}
    >
      <Trash2 size={11} />
    </button>
  )
}
