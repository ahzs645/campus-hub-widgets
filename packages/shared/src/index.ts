// Shared building blocks for the widget packages in this repo. This package
// declares no `campusHub.widgets` entry, so host discovery ignores it.
export { default as SourceUnavailable, type SourceUnavailableProps } from './SourceUnavailable';

export { createDemoImage, DemoBadge } from './demo';
export { contrastRatio, readableText } from './contrast';
export { fadedInk, inkOn, layerOn, tintOn } from './tone';
