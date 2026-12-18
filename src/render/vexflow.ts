/**
 * Bundle size: VexFlow, class by class. The package's entry points bring in every class it has
 * (EasyScore, Factory, its page layout engines, chant and lute notation...) through the VexFlow
 * object, a quarter of a megabyte the app never uses; taking each class from its own module leaves
 * the rest out. The package does not export these paths, so vite.config.ts aliases 'vexflow-src' to
 * its ES build and tsconfig.json to its types. Add a class here before using it in the drawing code.
 */
import { Font } from 'vexflow-src/font.js';
import { Metrics, MetricsDefaults } from 'vexflow-src/metrics.js';

export { Accidental } from 'vexflow-src/accidental.js';
export { AlternatingTremolo } from 'vexflow-src/alternatingtremolo.js';
export { Annotation, AnnotationVerticalJustify } from 'vexflow-src/annotation.js';
export { Articulation } from 'vexflow-src/articulation.js';
export { Beam } from 'vexflow-src/beam.js';
export { Bend } from 'vexflow-src/bend.js';
export { ClefNote } from 'vexflow-src/clefnote.js';
export { Curve } from 'vexflow-src/curve.js';
export { Dot } from 'vexflow-src/dot.js';
export { Element } from 'vexflow-src/element.js';
export { Formatter } from 'vexflow-src/formatter.js';
export { Fraction } from 'vexflow-src/fraction.js';
export { GraceNote } from 'vexflow-src/gracenote.js';
export { GraceNoteGroup } from 'vexflow-src/gracenotegroup.js';
export { Modifier } from 'vexflow-src/modifier.js';
export { ModifierContext } from 'vexflow-src/modifiercontext.js';
export { MultiMeasureRest } from 'vexflow-src/multimeasurerest.js';
export { NoteSubGroup } from 'vexflow-src/notesubgroup.js';
export { Ornament } from 'vexflow-src/ornament.js';
export { Parenthesis } from 'vexflow-src/parenthesis.js';
export type { RenderContext } from 'vexflow-src/rendercontext.js';
export { Renderer } from 'vexflow-src/renderer.js';
export { Stave } from 'vexflow-src/stave.js';
export { BarlineType } from 'vexflow-src/stavebarline.js';
export { StaveConnector } from 'vexflow-src/staveconnector.js';
export { StaveModifierPosition } from 'vexflow-src/stavemodifier.js';
export { StaveNote, type StaveNoteStruct } from 'vexflow-src/stavenote.js';
export { StaveTie } from 'vexflow-src/stavetie.js';
export { VoltaType } from 'vexflow-src/stavevolta.js';
export { Stem } from 'vexflow-src/stem.js';
export { Stroke } from 'vexflow-src/strokes.js';
export { SVGContext } from 'vexflow-src/svgcontext.js';
export { TabNote } from 'vexflow-src/tabnote.js';
export { TabSlide } from 'vexflow-src/tabslide.js';
export { TabStave } from 'vexflow-src/tabstave.js';
export { TabTie } from 'vexflow-src/tabtie.js';
export { TickContext } from 'vexflow-src/tickcontext.js';
export { Tremolo } from 'vexflow-src/tremolo.js';
export { Tuplet } from 'vexflow-src/tuplet.js';
export { Vibrato } from 'vexflow-src/vibrato.js';
export { Voice } from 'vexflow-src/voice.js';
export { Font, Metrics };

/** The font settings of the package's VexFlow object (src/vexflow.ts there), without the rest of it. */
export const VexFlow = {
  /** Music font first, then text fallbacks. */
  setFonts(...fontNames: string[]): void {
    const names = fontNames.flatMap((name) => name.split(',').map((part) => part.trim())).filter(Boolean);
    MetricsDefaults.fontFamily = names.join(',');
    const textNames = names.filter((name) => Font.TEXT_FONT_NAMES.includes(name));
    VexFlow.setTextFonts(...(textNames.length ? textNames : ['Academico']));
  },
  setTextFonts(...fontNames: string[]): void {
    MetricsDefaults.textFontFamily = [...new Set([...fontNames, ...VexFlow.getFonts()])].join(',');
    Metrics.clear();
  },
  getFonts(): string[] {
    return (Metrics.get('fontFamily') as string).split(',');
  },
};
