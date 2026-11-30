import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { ClozeContent, ImageOcclusionContent, McqContent, ShortAnswerContent } from '../../types'
import {
  type Attempt,
  answersMatch,
  choiceLetter,
  attemptLabel,
  correctAnswerLabel,
  derivedGrade,
  initialAttempt,
  isAttemptComplete,
  isCorrect,
  normalizeAnswer,
  pickOcclusionRegion,
  stepAfterAnswer,
} from './grading'

const shortAnswer: ShortAnswerContent = {
  kind: 'short-answer',
  answer: 'Mitochondria',
  acceptableAnswers: ['the mitochondria'],
  answerImage: null,
}

const cloze: ClozeContent = {
  kind: 'cloze',
  text: 'The mitochondria is the {{powerhouse}} of the cell',
}

const mcq: McqContent = {
  kind: 'mcq',
  options: ['Nucleus', 'Mitochondria', 'Ribosome'],
  correctIndex: 1,
}

const imageOcclusion: ImageOcclusionContent = {
  kind: 'image-occlusion',
  image: null,
  imageDataUrl: 'data:image/jpeg;base64,AAAA',
  occlusions: [
    { id: 'r1', xPct: 10, yPct: 10, widthPct: 20, heightPct: 20, label: 'Nucleus' },
    { id: 'r2', xPct: 40, yPct: 40, widthPct: 20, heightPct: 20, label: 'Mitochondria' },
  ],
}

const imageOcclusionAttempt = (targetRegionId: string, response: string): Attempt => ({
  kind: 'image-occlusion',
  targetRegionId,
  response,
})

describe('normalizeAnswer', () => {
  it('lowercases and trims', () => {
    expect(normalizeAnswer('  Mitochondria  ')).toBe('mitochondria')
  })

  it('ignores LaTeX dollar delimiters', () => {
    expect(normalizeAnswer('$x^2$')).toBe('x^2')
    expect(normalizeAnswer('costs $5 and $10')).toBe('costs $5 and $10')
  })

  it('collapses internal whitespace', () => {
    expect(normalizeAnswer('the   powerhouse')).toBe('the powerhouse')
  })

  it('strips trailing punctuation', () => {
    expect(normalizeAnswer('Powerhouse.')).toBe('powerhouse')
    expect(normalizeAnswer('Powerhouse!!')).toBe('powerhouse')
    expect(normalizeAnswer('"Powerhouse"')).toBe('"powerhouse')
  })

  it('never grows the string and never leaves an uppercase letter, for any input', () => {
    // NOT idempotent in general: stripping a trailing quote can expose a
    // character that was only non-trailing because of a space before it
    // (e.g. normalizeAnswer('! \'') === '! ', but normalizing THAT again
    // trims the now-trailing space and strips the '!' too, giving ''). That
    // never happens in practice — grading calls this exactly once per side
    // of a comparison — so idempotence isn't a real invariant of this
    // function; length-never-grows and always-lowercase are.
    fc.assert(
      fc.property(fc.string(), (input) => {
        const result = normalizeAnswer(input)
        expect(result.length).toBeLessThanOrEqual(input.length)
        expect(result).toBe(result.toLowerCase())
      }),
    )
  })
})

describe('short-answer grading', () => {
  it('accepts an exact match, case-insensitively', () => {
    const attempt = { kind: 'short-answer' as const, response: 'mitochondria' }
    expect(isCorrect(shortAnswer, attempt)).toBe(true)
  })

  it('accepts an acceptable-answers match', () => {
    const attempt = { kind: 'short-answer' as const, response: 'The Mitochondria' }
    expect(isCorrect(shortAnswer, attempt)).toBe(true)
  })

  it('tolerates extra whitespace and trailing punctuation', () => {
    const attempt = { kind: 'short-answer' as const, response: '  mitochondria.  ' }
    expect(isCorrect(shortAnswer, attempt)).toBe(true)
  })

  it('rejects a wrong answer', () => {
    const attempt = { kind: 'short-answer' as const, response: 'nucleus' }
    expect(isCorrect(shortAnswer, attempt)).toBe(false)
  })
})

describe('cloze grading', () => {
  it('accepts the deleted word, case-insensitively', () => {
    const attempt = { kind: 'cloze' as const, response: 'Powerhouse' }
    expect(isCorrect(cloze, attempt)).toBe(true)
  })

  it('rejects a wrong word', () => {
    const attempt = { kind: 'cloze' as const, response: 'engine' }
    expect(isCorrect(cloze, attempt)).toBe(false)
  })
})

describe('mcq grading', () => {
  it('accepts the correct index', () => {
    const attempt = { kind: 'mcq' as const, selectedIndex: 1 }
    expect(isCorrect(mcq, attempt)).toBe(true)
  })

  it('rejects a wrong index', () => {
    const attempt = { kind: 'mcq' as const, selectedIndex: 0 }
    expect(isCorrect(mcq, attempt)).toBe(false)
  })

  it('rejects an unselected attempt', () => {
    const attempt = { kind: 'mcq' as const, selectedIndex: null }
    expect(isCorrect(mcq, attempt)).toBe(false)
  })
})

describe('isAttemptComplete', () => {
  it('requires non-blank text for short-answer and cloze', () => {
    expect(isAttemptComplete(shortAnswer, { kind: 'short-answer', response: '   ' })).toBe(false)
    expect(isAttemptComplete(shortAnswer, { kind: 'short-answer', response: 'x' })).toBe(true)
    expect(isAttemptComplete(cloze, { kind: 'cloze', response: '' })).toBe(false)
  })

  it('requires a selection for mcq', () => {
    expect(isAttemptComplete(mcq, { kind: 'mcq', selectedIndex: null })).toBe(false)
    expect(isAttemptComplete(mcq, { kind: 'mcq', selectedIndex: 0 })).toBe(true)
  })
})

describe('correctAnswerLabel', () => {
  it('returns the canonical answer per content kind', () => {
    expect(correctAnswerLabel(shortAnswer, { kind: 'short-answer', response: '' })).toBe('Mitochondria')
    expect(correctAnswerLabel(cloze, { kind: 'cloze', response: '' })).toBe('powerhouse')
    expect(correctAnswerLabel(mcq, { kind: 'mcq', selectedIndex: null })).toBe('Mitochondria')
  })

  it('returns the tested region label for image-occlusion', () => {
    expect(correctAnswerLabel(imageOcclusion, imageOcclusionAttempt('r1', ''))).toBe('Nucleus')
    expect(correctAnswerLabel(imageOcclusion, imageOcclusionAttempt('r2', ''))).toBe('Mitochondria')
  })
})

describe('attemptLabel', () => {
  it('echoes back free-text responses', () => {
    expect(attemptLabel(shortAnswer, { kind: 'short-answer', response: 'nucleus' })).toBe('nucleus')
    expect(attemptLabel(cloze, { kind: 'cloze', response: 'engine' })).toBe('engine')
  })

  it('resolves the selected mcq option text', () => {
    expect(attemptLabel(mcq, { kind: 'mcq', selectedIndex: 0 })).toBe('Nucleus')
    expect(attemptLabel(mcq, { kind: 'mcq', selectedIndex: null })).toBe('')
  })
})

describe('initialAttempt', () => {
  it('seeds an empty attempt matching the content kind', () => {
    expect(initialAttempt(shortAnswer)).toEqual({ kind: 'short-answer', response: '' })
    expect(initialAttempt(cloze)).toEqual({ kind: 'cloze', response: '' })
    expect(initialAttempt(mcq)).toEqual({ kind: 'mcq', selectedIndex: null })
  })

  it('seeds an image-occlusion attempt targeting one of the content regions', () => {
    const attempt = initialAttempt(imageOcclusion)
    expect(attempt.kind).toBe('image-occlusion')
    expect(attempt).toMatchObject({ response: '' })
    expect(attempt.kind === 'image-occlusion' && ['r1', 'r2'].includes(attempt.targetRegionId)).toBe(true)
  })
})

describe('pickOcclusionRegion', () => {
  it('always returns one of the content regions', () => {
    for (let i = 0; i < 20; i++) {
      const region = pickOcclusionRegion(imageOcclusion)
      expect(['r1', 'r2']).toContain(region.id)
    }
  })

  it('always returns the card own region when it names one (one card per label)', () => {
    const own: ImageOcclusionContent = { ...imageOcclusion, askedRegionId: 'r2' }
    for (let i = 0; i < 20; i++) expect(pickOcclusionRegion(own).id).toBe('r2')
    expect(initialAttempt(own)).toMatchObject({ targetRegionId: 'r2' })
  })

  it('returns the only region when there is just one', () => {
    const single: ImageOcclusionContent = {
      kind: 'image-occlusion',
      image: null,
      imageDataUrl: imageOcclusion.imageDataUrl,
      occlusions: [imageOcclusion.occlusions[0]!],
    }
    expect(pickOcclusionRegion(single).id).toBe('r1')
  })
})

describe('image-occlusion grading', () => {
  it('accepts the tested region label, case-insensitively and trimmed', () => {
    expect(isCorrect(imageOcclusion, imageOcclusionAttempt('r1', '  nucleus  '))).toBe(true)
    expect(isCorrect(imageOcclusion, imageOcclusionAttempt('r2', 'Mitochondria.'))).toBe(true)
  })

  it('rejects a label that belongs to a different region', () => {
    expect(isCorrect(imageOcclusion, imageOcclusionAttempt('r1', 'Mitochondria'))).toBe(false)
  })

  it('rejects an unknown target region id', () => {
    expect(isCorrect(imageOcclusion, imageOcclusionAttempt('does-not-exist', 'Nucleus'))).toBe(false)
  })

  it('requires non-blank text to be complete', () => {
    expect(isAttemptComplete(imageOcclusion, imageOcclusionAttempt('r1', '   '))).toBe(false)
    expect(isAttemptComplete(imageOcclusion, imageOcclusionAttempt('r1', 'Nucleus'))).toBe(true)
  })

  it('echoes back the free-text response as the attempt label', () => {
    expect(attemptLabel(imageOcclusion, imageOcclusionAttempt('r1', 'my guess'))).toBe('my guess')
  })
})

describe('stepAfterAnswer', () => {
  it('goes to confidence only when the prompt is enabled', () => {
    expect(stepAfterAnswer(true)).toBe('confidence')
    expect(stepAfterAnswer(false)).toBe('reveal')
  })
})

describe('derivedGrade', () => {
  it('maps correct to good and incorrect to again', () => {
    expect(derivedGrade(true)).toBe('good')
    expect(derivedGrade(false)).toBe('again')
  })
})

describe('answersMatch: lenient multiple-choice answers', () => {
  const denominator = 'D (Denominator) -- The denominator is the number below the fraction line.'
  const proper = 'B (Proper) -- A proper fraction is one in which the numerator is smaller.'
  it.each([
    ['d', denominator],
    ['D.', denominator],
    ['(d)', denominator],
    ['D)', denominator],
    ['denominator', denominator],
    ['D (Denominator)', denominator],
    ['B. Proper', proper],
    ['b', proper],
    ['proper', proper],
    ['B. Proper', 'B. Proper'],
    ['b', 'B. Proper'],
    ['Proper', 'B. Proper'],
    ['c', 'C'],
    ['C - Mixed', 'C - Mixed number'],
  ])('accepts %j for %j', (response, answer) => {
    expect(answersMatch(response, answer)).toBe(true)
  })

  it.each([
    ['c', denominator],
    ['numerator', denominator],
    ['a', 'a dog'],
    ['a', 'a-ha'],
    ['', 'D'],
    ['A. Improper', proper],
  ])('rejects %j for %j', (response, answer) => {
    expect(answersMatch(response, answer)).toBe(false)
  })

  it('choiceLetter ignores words that merely start with a letter', () => {
    expect(choiceLetter('a dog')).toBeNull()
    expect(choiceLetter('Apple')).toBeNull()
    expect(choiceLetter('(B) thing')).toBe('b')
  })
})
