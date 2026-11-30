import type { CardContent, Grade, ImageOcclusionContent, OcclusionRegion } from '../../types'
import { stripMathDelimiters } from '../../lib/math/split'
import { clozeAnswer } from './cloze'

/** Canonical order of the FSRS self-rating grades, also used for the 1-4 keyboard shortcuts. */
export const GRADE_ORDER: readonly Grade[] = ['again', 'hard', 'good', 'easy']

export type StudyStep = 'answer' | 'confidence' | 'reveal'

/** Which step follows a completed answer: the confidence prompt only when enabled, else straight to the reveal. */
export const stepAfterAnswer = (confidencePromptEnabled: boolean): Exclude<StudyStep, 'answer'> =>
  confidencePromptEnabled ? 'confidence' : 'reveal'

/** The FSRS grade when the learner is not asked to self-rate: correct -> good, incorrect -> again. */
export const derivedGrade = (correct: boolean): Grade => (correct ? 'good' : 'again')

/**
 * Pure grading logic, decoupled from React. One `Attempt` variant per
 * `CardContent` kind — every function below exhaustively switches on
 * `content.kind` (or `attempt.kind`) and deliberately has no `default`
 * branch, so an unhandled card kind is a TypeScript build error, not a
 * silent runtime bug.
 */

export type Attempt =
  | { readonly kind: 'short-answer'; readonly response: string }
  | { readonly kind: 'cloze'; readonly response: string }
  | { readonly kind: 'mcq'; readonly selectedIndex: number | null }
  | { readonly kind: 'image-occlusion'; readonly targetRegionId: string; readonly response: string }

/**
 * An image-occlusion card can have several regions; a single review only
 * quizzes one of them, matching the "one clear question per card" pattern
 * every other kind follows. Picked at random each time the card comes up,
 * so a multi-region card exercises all of its regions across repeated
 * reviews instead of always asking about the same one.
 */
export const pickOcclusionRegion = (content: ImageOcclusionContent): OcclusionRegion => {
  // A one-card-per-label diagram card names its own region: always that one.
  const own = content.occlusions.find((region) => region.id === content.askedRegionId)
  if (own !== undefined) return own
  const index = Math.floor(Math.random() * content.occlusions.length)
  // `occlusions` is schema-guaranteed non-empty (`.min(1)`) and `index` is
  // always in range, so this indexed access always resolves.
  return content.occlusions[index]!
}

/** The empty attempt to seed a fresh review with, matching the card's content kind. */
export const initialAttempt = (content: CardContent): Attempt => {
  switch (content.kind) {
    case 'short-answer':
      return { kind: 'short-answer', response: '' }
    case 'cloze':
      return { kind: 'cloze', response: '' }
    case 'mcq':
      return { kind: 'mcq', selectedIndex: null }
    case 'image-occlusion':
      return { kind: 'image-occlusion', targetRegionId: pickOcclusionRegion(content).id, response: '' }
  }
}

/**
 * Normalizes free-text answers for comparison: drop LaTeX `$` delimiters (so a stored `$x^2$` matches a
 * typed `x^2`), trim, lowercase, collapse internal whitespace, and strip trailing punctuation.
 */
export const normalizeAnswer = (input: string): string =>
  stripMathDelimiters(input)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.,!?;:'"]+$/, '')

/**
 * A leading answer-choice letter: "D", "d.", "(b)", "B) ...", "C: ...", "D (Denominator) -- ...", "A - ...".
 * A bare word that merely starts with a letter ("a dog", "a-ha") is not one: the letter must stand alone
 * or be followed by `.`, `)`, `:`, `]`, an opening paren, or a spaced dash.
 */
const CHOICE_LETTER = /^\s*[([]?([a-h])(?:[.):\]]|\s*\(|\s+[-\u2013\u2014]|\s*$)/i

/** The choice letter `text` leads with, lowercased, or `null`. Exported for tests. */
export const choiceLetter = (text: string): string | null => CHOICE_LETTER.exec(text)?.[1]?.toLowerCase() ?? null

/** Splits off a trailing explanation: "D (Denominator) -- The denominator is..." -> "D (Denominator)". */
const EXPLANATION_SEPARATOR = /\s+(?:--|\u2014|\u2013)\s+/

/**
 * The shorter forms a stored answer may be typed as, besides the whole string: the part before an
 * explanation separator, and the choice text after a leading letter, unwrapped from parens
 * ("D (Denominator) -- ..." -> "Denominator"; "B. Proper" -> "Proper").
 */
const answerForms = (answer: string): readonly string[] => {
  const head = answer.split(EXPLANATION_SEPARATOR)[0] ?? answer
  const match = CHOICE_LETTER.exec(head)
  const afterLetter =
    match === null ? null : head.slice(match[0].length).trim().replace(/^\(/, '').replace(/\)$/, '').trim()
  return [answer, head, ...(afterLetter !== null && afterLetter !== '' ? [afterLetter] : [])]
}

/**
 * Whether a typed response matches a stored answer. Beyond exact (normalized) equality it accepts the
 * multiple-choice shapes question banks use: the same choice letter in any dress ("d", "D.", "(d)",
 * "B. Proper" vs "B (Proper) -- ..."), the answer without its trailing "-- explanation", or the
 * choice text alone ("denominator").
 */
export const answersMatch = (response: string, answer: string): boolean => {
  const normalized = normalizeAnswer(response)
  if (normalized === '') return false
  if (answerForms(answer).some((form) => normalizeAnswer(form) === normalized)) return true
  const answerLetter = choiceLetter(answer.split(EXPLANATION_SEPARATOR)[0] ?? answer)
  return answerLetter !== null && choiceLetter(response) === answerLetter
}

/** Whether the attempt has enough content to be submitted for grading. */
export const isAttemptComplete = (content: CardContent, attempt: Attempt): boolean => {
  switch (content.kind) {
    case 'short-answer':
      return attempt.kind === 'short-answer' && attempt.response.trim() !== ''
    case 'cloze':
      return attempt.kind === 'cloze' && attempt.response.trim() !== ''
    case 'mcq':
      return attempt.kind === 'mcq' && attempt.selectedIndex !== null
    case 'image-occlusion':
      return attempt.kind === 'image-occlusion' && attempt.response.trim() !== ''
  }
}

/** Grades a completed attempt against the card's content. */
export const isCorrect = (content: CardContent, attempt: Attempt): boolean => {
  switch (content.kind) {
    case 'short-answer': {
      if (attempt.kind !== 'short-answer') return false
      return [content.answer, ...content.acceptableAnswers].some((candidate) =>
        answersMatch(attempt.response, candidate),
      )
    }
    case 'cloze': {
      if (attempt.kind !== 'cloze') return false
      const answer = clozeAnswer(content.text)
      return answer !== null && answersMatch(attempt.response, answer)
    }
    case 'mcq': {
      if (attempt.kind !== 'mcq' || attempt.selectedIndex === null) return false
      return attempt.selectedIndex === content.correctIndex
    }
    case 'image-occlusion': {
      if (attempt.kind !== 'image-occlusion') return false
      const target = content.occlusions.find((region) => region.id === attempt.targetRegionId)
      if (target === undefined) return false
      return answersMatch(attempt.response, target.label)
    }
  }
}

/**
 * The canonical correct-answer text, for display during reveal. Every other
 * kind has a single fixed answer; image-occlusion has one per region, so
 * this also takes the `attempt` to know which region was actually tested.
 */
export const correctAnswerLabel = (content: CardContent, attempt: Attempt): string => {
  switch (content.kind) {
    case 'short-answer':
      return content.answer
    case 'cloze':
      return clozeAnswer(content.text) ?? ''
    case 'mcq':
      return content.options[content.correctIndex] ?? ''
    case 'image-occlusion': {
      if (attempt.kind !== 'image-occlusion') return ''
      return content.occlusions.find((region) => region.id === attempt.targetRegionId)?.label ?? ''
    }
  }
}

/** What the learner actually answered, for display during reveal. */
export const attemptLabel = (content: CardContent, attempt: Attempt): string => {
  switch (content.kind) {
    case 'short-answer':
      return attempt.kind === 'short-answer' ? attempt.response : ''
    case 'cloze':
      return attempt.kind === 'cloze' ? attempt.response : ''
    case 'mcq':
      return attempt.kind === 'mcq' && attempt.selectedIndex !== null
        ? (content.options[attempt.selectedIndex] ?? '')
        : ''
    case 'image-occlusion':
      return attempt.kind === 'image-occlusion' ? attempt.response : ''
  }
}
