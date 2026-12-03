'use client'

/**
 * ActionsPanel.tsx — 动作面板（录制命令序列 → 播放；对照 spec/panels.md 动作面板）
 */
import { Play, Square, Circle, Trash2 } from 'lucide-react'
import { useEditor } from '@/lib/editor/store'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const COMMAND_LABELS: Record<string, string> = {
  'auto-tone': '自动色调',
  'auto-contrast': '自动对比度',
  'auto-color': '自动颜色',
  desaturate: '去色',
  'gaussian-blur': '高斯模糊',
  'add-layer': '新建图层',
  'merge-down': '向下合并',
  flatten: '拼合图像',
  'rotate-cw': '顺时针旋转90°',
  'flip-h': '水平翻转',
  'image-size': '图像大小…',
}

export function ActionsPanel() {
  const actions = useEditor(s => s.actions)
  const recording = useEditor(s => s.recording)
  const startRecording = useEditor(s => s.startRecording)
  const stopRecording = useEditor(s => s.stopRecording)
  const playAction = useEditor(s => s.playAction)
  const deleteAction = useEditor(s => s.deleteAction)
  const moveAction = useEditor(s => s.moveAction)

  return (
    <div className="flex flex-col" data-testid="actions-panel">
      <div className="h-7 flex items-center gap-1 px-2 border-b border-neutral-800">
        <Button variant="ghost" size="sm" className="h-6 w-6 p-0" title={recording ? '停止记录' : '开始记录'} onClick={() => (recording ? stopRecording() : startRecording())}>
          {recording ? <Square size={12} className="text-red-400" /> : <Circle size={12} />}
        </Button>
        <span className="text-[10px] text-neutral-500">{recording ? '记录中…（菜单/命令将写入动作）' : '播放从选中项开始'}</span>
      </div>
      <div className="max-h-[180px] overflow-y-auto">
        {actions.length === 0 && (
          <div className="px-3 py-2 text-[11px] text-neutral-600">暂无动作 — 点击圆点开始记录命令</div>
        )}
        {actions.map((a, i) => (
          <div
            key={a.id}
            className={cn(
              'group flex items-center gap-2 px-3 py-1 text-[12px]',
              a.command === '__noop' ? 'text-neutral-500' : 'text-neutral-300 hover:bg-neutral-700/40',
            )}
          >
            {a.command === '__noop' ? (
              <span className="text-[10px]">{recording ? '■ 记录中' : '— 记录集'}</span>
            ) : (
              <button
                type="button"
                className="text-neutral-500 hover:text-green-400"
                title="从此处播放"
                onClick={() => playAction(a.id)}
              >
                <Play size={11} />
              </button>
            )}
            <span className="flex-1 truncate" title={a.command}>
              {a.command === '__noop' ? a.label : (COMMAND_LABELS[a.command] ?? a.command)}
              {a.command !== '__noop' && <span className="text-[9px] text-neutral-600 ml-1">#{i}</span>}
            </span>
            {a.command !== '__noop' && (
              <span className="flex items-center gap-1">
                <button type="button" className="text-neutral-500 hover:text-neutral-200" title="上移" aria-label={`上移 ${a.label}`} onClick={() => moveAction(a.id, 'up')}>↑</button>
                <button type="button" className="text-neutral-500 hover:text-neutral-200" title="下移" aria-label={`下移 ${a.label}`} onClick={() => moveAction(a.id, 'down')}>↓</button>
                <button
                  type="button"
                  className="opacity-0 group-hover:opacity-100 text-neutral-500 hover:text-red-400"
                  onClick={() => deleteAction(a.id)}
                  title="删除动作"
                >
                  <Trash2 size={11} />
                </button>
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
