import { motion } from 'motion/react';

interface EditorialQuestionProps {
  text: string;
  emphasis?: string;
  as?: 'h1' | 'h2';
  tone?: 'light' | 'navy';
  reducedMotion: boolean;
  immediate?: boolean;
  className?: string;
}

/**
 * Word-by-word editorial reveal with optional Moga Medium Italic emphasis.
 * Renders immediately crisp text on the hero and supports prefers-reduced-motion.
 */
export function EditorialQuestion({
  text,
  emphasis,
  as: Tag = 'h2',
  tone = 'light',
  reducedMotion,
  immediate = false,
  className = '',
}: EditorialQuestionProps) {
  const words = text.split(' ');
  const emphasisWords = emphasis ? emphasis.split(' ') : [];
  const shadowClass = tone === 'navy' ? 'scoop-q-navy' : 'scoop-q-light';

  const isEmphasized = (idx: number): boolean => {
    if (emphasisWords.length === 0) return false;
    for (let start = 0; start <= words.length - emphasisWords.length; start++) {
      let match = true;
      for (let j = 0; j < emphasisWords.length; j++) {
        if (words[start + j] !== emphasisWords[j]) {
          match = false;
          break;
        }
      }
      if (match && idx >= start && idx < start + emphasisWords.length) {
        return true;
      }
    }
    return false;
  };

  return (
    <Tag className={`${shadowClass} ${className}`}>
      {words.map((word, idx) => {
        const em = isEmphasized(idx);
        const wordClass = em ? 'inline-block italic font-medium' : 'inline-block';

        return (
          <span key={`${word}-${String(idx)}`}>
            {reducedMotion ? (
              <span className={wordClass}>{word}</span>
            ) : (
              <motion.span
                className={wordClass}
                initial={immediate ? { y: 8 } : { opacity: 0, y: 14, filter: 'blur(5px)' }}
                {...(immediate
                  ? { animate: { y: 0 } }
                  : {
                      whileInView: { opacity: 1, y: 0, filter: 'blur(0px)' },
                      viewport: { once: true, amount: 0.25 },
                    })}
                transition={{
                  duration: immediate ? 0.35 : 0.45,
                  delay: idx * (immediate ? 0.02 : 0.032),
                  ease: [0.22, 1, 0.36, 1],
                }}
              >
                {word}
              </motion.span>
            )}
            {idx < words.length - 1 ? ' ' : ''}
          </span>
        );
      })}
    </Tag>
  );
}
