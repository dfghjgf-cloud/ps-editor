/**
 * filterOps.ts — 滤镜算子注册表（对照 spec/dialogs.md 滤镜参数）
 * 滤镜统一签名: (data, w, h, params) => void，原地修改 RGBA 数据。
 * 内置滤镜来自 filters.ts；扩展滤镜（液化外的像素滤镜）经 registerFilterOp 注册。
 */
import {
  boxBlurFilter, cameraRawFilter, cloudsFilter, despeckleFilter, differenceCloudsFilter, embossFilter,
  findEdgesFilter, gaussianBlurFilter, highPassFilter, lensFlareFilter, maximumFilter,
  medianFilter, mezzotintFilter, minimumFilter, motionBlurFilter, mosaicFilter, noiseFilter,
  offsetFilter, pinchFilter, pointillizeFilter, reduceNoiseFilter, rippleFilter,
  sharpenFilter, spherizeFilter, usmSharpenFilter, windFilter,
} from './filters'

export type FilterFn = (data: Uint8ClampedArray, w: number, h: number, params: Record<string, number>) => void

const OPS: Record<string, FilterFn> = {
  gaussian: gaussianBlurFilter,
  motion: motionBlurFilter,
  usm: usmSharpenFilter,
  sharpen: (d, w, h) => sharpenFilter(d, w, h),
  noise: (d, _w, _h, p) => noiseFilter(d, p),
  mosaic: mosaicFilter,
  emboss: embossFilter,
  'find-edges': (d, w, h) => findEdgesFilter(d, w, h),
  highpass: highPassFilter,
  'box-blur': boxBlurFilter,
  median: medianFilter,
  despeckle: (d, w, h) => despeckleFilter(d, w, h),
  'reduce-noise': reduceNoiseFilter,
  pointillize: pointillizeFilter,
  mezzotint: mezzotintFilter,
  wind: windFilter,
  ripple: rippleFilter,
  spherize: spherizeFilter,
  pinch: pinchFilter,
  clouds: (d, w, h, p) => cloudsFilter(d, w, h, p),
  'difference-clouds': (d, w, h, p) => differenceCloudsFilter(d, w, h, p),
  'lens-flare': lensFlareFilter,
  offset: offsetFilter,
  maximum: maximumFilter,
  minimum: minimumFilter,
  'camera-raw': cameraRawFilter,
}

export function registerFilterOp(id: string, fn: FilterFn): void {
  OPS[id] = fn
}

export function hasFilterOp(id: string): boolean {
  return id in OPS
}

/** 应用滤镜算子；未知滤镜返回 false */
export function applyFilterOp(id: string, data: Uint8ClampedArray, w: number, h: number, params: Record<string, number>): boolean {
  const fn = OPS[id]
  if (!fn) return false
  fn(data, w, h, params)
  return true
}
