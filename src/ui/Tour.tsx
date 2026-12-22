import { useEffect, useState } from 'react';
import { store } from '../state/store';
import { endTour, goToTourStep, useTourAt } from '../state/tour';
import { touch } from './guide';
import { TOURS, type TourSight, type TourStep } from './tourSteps';

const onScreen = (el: Element) => el.getClientRects().length > 0;

function sight(): TourSight {
  const s = store.get();
  let notes = 0;
  for (const p of s.score.parts) for (const m of p.measures) for (const e of m.events) if (e.pitches.length) notes++;
  return {
    s,
    notes,
    tab: document.querySelector('.keypad-tab.is-on')?.id.replace('keypad-tab-', '') ?? null,
    exporting: !!document.querySelector('dialog[open][aria-label="Export"]'),
    sees: (selector) => [...document.querySelectorAll(selector)].some(onScreen),
  };
}


/** The guided tour's card over the score, and the ring around the control each step points at. */
export function Tour() {
  const tour = useTourAt();
  const steps = tour && TOURS[tour.id]?.steps;
  return tour && steps?.[tour.step] ? <TourCard key={`${tour.id}:${tour.step}`} at={tour.step} steps={steps} /> : null;
}

function TourCard({ at, steps }: { at: number; steps: TourStep[] }) {
  const step = steps[at];
  const last = at === steps.length - 1;
  const [done, setDone] = useState(false);

  // Watch for the step being done, and keep the ring on its control as menus and tabs open and close.
  useEffect(() => {
    const start = sight();
    let ringed: Element[] = [];
    const selectors = (!touch && step.keysTargets) || step.targets;
    const look = () => {
      const found = selectors.map((t) => [...document.querySelectorAll(t)].filter(onScreen)).find((list) => list.length) ?? [];
      if (found.length !== ringed.length || found.some((el, i) => el !== ringed[i])) {
        for (const el of ringed) el.classList.remove('tour-target');
        for (const el of found) el.classList.add('tour-target');
        ringed = found;
      }
      if (step.done?.(start, sight())) setDone(true);
    };
    look();
    const timer = window.setInterval(look, 250);
    const off = store.subscribe(look);
    return () => {
      window.clearInterval(timer);
      off();
      for (const el of ringed) el.classList.remove('tour-target');
    };
  }, [step]);

  // Done: say so for a moment, then the next step.
  useEffect(() => {
    if (!done || last) return;
    const timer = window.setTimeout(() => goToTourStep(at + 1), 1100);
    return () => window.clearTimeout(timer);
  }, [done, last, at]);

  return (
    <section className={`tour${done ? ' is-done' : ''}`} role="region" aria-label="Tour">
      <header className="tour-head">
        <p className="tour-count">
          Step {at + 1} of {steps.length}
        </p>
        <h2 className="tour-title">{step.title}</h2>
      </header>
      {/* Read out when the step changes, and when it is done. */}
      <p className="tour-text" role="status">
        {done && !last ? 'Done.' : touch ? step.touch : step.keys}
      </p>
      <div className="tour-buttons">
        {last ? (
          <button type="button" className="btn btn-primary" onClick={endTour}>
            Finish
          </button>
        ) : (
          <>
            <button type="button" className="btn" onClick={() => goToTourStep(at + 1)}>
              Skip this step
            </button>
            <button type="button" className="link" onClick={endTour}>
              End tour
            </button>
          </>
        )}
      </div>
    </section>
  );
}
