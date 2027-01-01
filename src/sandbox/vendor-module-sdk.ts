/**
 * The module SDK as the sandbox sees it: the pure visualization primitives a generated lab
 * composes from, and nothing else. `scripts/vendor-module-sdk.mjs` bundles this file (with
 * d3-shape and the few lucide icons it needs) into one IIFE that the sandbox bundler
 * substitutes for `@app/module-sdk`, exactly as it substitutes the vendored React for `react`.
 *
 * Only the primitives the lab prompt names are re-exported. Anything that reaches the host
 * (the ONNX model runtime, the 3D stages, the tiny-lm trainer) is deliberately absent: a
 * generated lab cannot reach those through the sandbox, and `LabSurface` works without a
 * `CardInfoProvider` because the context's default is an empty explanation map (the info
 * button is simply omitted).
 */
export {
  ArcDiagram,
  BarList,
  computationLinkPath,
  FormulaWithValues,
  GoalMeter,
  Heatmap,
  LabSurface,
  LineChart,
  Metric,
  niceTicks,
  PredictCheck,
  RangeControl,
  SegmentedControl,
  smoothLinePath,
  StageFlow,
  StepPager,
  StepThroughController,
  SurfaceHeading,
  useMeasuredWidth,
  VectorChip,
} from "../module-sdk/visualizations";
export type {
  BarListItem,
  LineSeries,
  PlotPoint,
  SeriesTone,
  StageFlowStage,
} from "../module-sdk/visualizations";
