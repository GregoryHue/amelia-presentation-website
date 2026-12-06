import { useRef, useState } from 'react';
import { motion, useMotionValueEvent, useScroll, useTransform } from 'motion/react';
import './StickyScrollReveal.css';

// Port of Aceternity UI's "Sticky Scroll Reveal" to plain CSS. Two changes
// from the original:
// - It's driven by the page's own scroll instead of an inner fixed-height
//   scroll box, so it reads as part of the page rather than a widget.
// - The sticky side isn't swapped per item: `renderVisual` gets a single
//   0-1 progress value (0 = first item centred, 1 = last item centred) so
//   one continuous visual can be scrubbed across the whole section.
function StickyScrollReveal({ content, renderVisual }) {
  const textRef = useRef(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const count = content.length;

  // 0 when the text column's top reaches the viewport centre, 1 when its
  // bottom does. Items are equal height, so item i is centred at
  // (i + 0.5) / count.
  const { scrollYProgress } = useScroll({ target: textRef, offset: ['start center', 'end center'] });

  const visualProgress = useTransform(scrollYProgress, (p) => {
    if (count < 2) return Math.min(1, Math.max(0, p));
    const v = (p - 0.5 / count) / ((count - 1) / count);
    return Math.min(1, Math.max(0, v));
  });

  useMotionValueEvent(scrollYProgress, 'change', (p) => {
    const next = Math.min(count - 1, Math.max(0, Math.floor(p * count)));
    setActiveIndex((prev) => (prev === next ? prev : next));
  });

  return (
    <div className="sticky-scroll">
      <div ref={textRef} className="sticky-scroll__text">
        {content.map((item, index) => (
          <motion.article
            key={item.title}
            className="sticky-scroll__item"
            initial={false}
            animate={{ opacity: activeIndex === index ? 1 : 0.3 }}
            transition={{ duration: 0.4, ease: 'easeOut' }}
          >
            {item.eyebrow && <span className="sticky-scroll__eyebrow">{item.eyebrow}</span>}
            <h3 className="sticky-scroll__title">{item.title}</h3>
            <p className="sticky-scroll__description">{item.description}</p>
          </motion.article>
        ))}
      </div>

      <div className="sticky-scroll__visual-track">
        <div className="sticky-scroll__visual">{renderVisual(visualProgress)}</div>
      </div>
    </div>
  );
}

export default StickyScrollReveal;
