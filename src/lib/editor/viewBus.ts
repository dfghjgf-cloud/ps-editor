/** 视图命令总线：快捷键 → CanvasStage（缩放需要视口尺寸） */
export type ViewCommand = 'fit' | '100' | 'in' | 'out'

type Listener = (c: ViewCommand) => void
const listeners = new Set<Listener>()

export function emitViewCommand(c: ViewCommand): void {
  listeners.forEach(l => l(c))
}

export function onViewCommand(l: Listener): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
