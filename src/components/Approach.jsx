import { useReveal } from '../hooks/useReveal';
import StickyScrollReveal from './StickyScrollReveal';
import ScrubbedFrames from './ScrubbedFrames';
import './Approach.css';

// Frames of map_transition.mp4 (a city that turns into a cell), with the
// black background keyed out to transparency so it sits on either theme.
const FRAME_MODULES = import.meta.glob('../assets/map-frames/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});
const FRAMES = Object.keys(FRAME_MODULES)
  .sort()
  .map((key) => FRAME_MODULES[key]);

const STEPS = [
  {
    eyebrow: 'The map',
    title: 'Every journey starts with a map',
    description:
      'A city is a maze of streets, landmarks and crossroads. With a good map, getting from A to B stops being guesswork: you can see where you are, where you want to go, and every road in between.',
  },
  {
    eyebrow: 'The territory',
    title: 'Biology has its maps too',
    description:
      'Genomes, pathways and cells are territories just as dense as any city. Bioinformatics charts them: reference genomes, gene annotations and molecular pathways are the streets and landmarks of the living world.',
  },
  {
    eyebrow: 'The problem',
    title: 'Too many roads',
    description:
      'Between raw sequencing data and an answer lie countless possible routes: tools, parameters, databases, each with its own detours. Picking the right path usually takes years of experience, or a lot of trial and error.',
  },
  {
    eyebrow: 'The route',
    title: 'Amelia finds the best path',
    description:
      'Like a navigation app for your research, Amelia starts from your data and your question, then charts the pipeline that gets you there. You focus on the destination; she takes care of the turns.',
  },
];

function Approach() {
  const [headRef, headVisible] = useReveal();

  return (
    <section id="approach" className="approach section-pad">
      <div className="container">
        <div ref={headRef} className={`approach__head reveal ${headVisible ? 'reveal--visible' : ''}`}>
          <span className="eyebrow">The approach</span>
          <h2 className="approach__title">A map for your data</h2>
        </div>

        <StickyScrollReveal
          content={STEPS}
          renderVisual={(progress) => (
            <ScrubbedFrames
              frames={FRAMES}
              progress={progress}
              label="A miniature city slowly transforming into a biological cell"
            />
          )}
        />
      </div>
    </section>
  );
}

export default Approach;
