/**
 * The fonts of the Classic and Modern house styles: Bravura for the music, Academico for text in the
 * score. They are embedded in the bundle so they work offline (the Jazz style's fonts load the first
 * time a score asks for them: see house.ts). This is what the package's 'vexflow/bravura' entry does,
 * without that entry's import of every VexFlow class (see vexflow.ts).
 */
import { Academico } from 'vexflow-font-data/academico.js';
import { AcademicoBold } from 'vexflow-font-data/academicobold.js';
import { Bravura } from 'vexflow-font-data/bravura.js';
import { Font, VexFlow } from './vexflow';

void Promise.allSettled([
  Font.load('Bravura', Bravura, { display: 'block' }),
  Font.load('Academico', Academico, { display: 'swap' }),
  Font.load('Academico', AcademicoBold, { display: 'swap', weight: 'bold' }),
]);
VexFlow.setFonts('Bravura', 'Academico');
