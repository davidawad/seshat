import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react'
import { CardImage } from '../../components/CardImage'
import { Legible } from '../../components/Legible'
import { TESTIDS } from '../../lib/testids'
import { matchesBinding } from '../../lib/keybindings'
import { useKeybindings } from '../../lib/useKeybindings'
import { NAV_OPTION_ATTRIBUTE, useOptionNavigation } from '../../lib/useOptionNavigation'
import type { Grade, StudyCard } from '../../types'
import { type Attempt, GRADE_ORDER, attemptLabel, correctAnswerLabel, derivedGrade } from './grading'
import { ImageOcclusionReveal } from './ImageOcclusionReveal'
import { MathText } from '../../components/MathText'

const GRADE_LABELS: Record<Grade, string> = { again: 'Again', hard: 'Hard', good: 'Good', easy: 'Easy' }

/** action id in lib/keybindings.ts for each grade, in `GRADE_ORDER`. */
const GRADE_ACTION_IDS: readonly string[] = [
  'studyReveal.again',
  'studyReveal.hard',
  'studyReveal.good',
  'studyReveal.easy',
]

const GRADE_TESTIDS: Readonly<Record<Grade, string>> = {
  again: TESTIDS.studyGradeAgain,
  hard: TESTIDS.studyGradeHard,
  good: TESTIDS.studyGradeGood,
  easy: TESTIDS.studyGradeEasy,
}

const GRADE_VALUES: readonly { readonly value: Grade; readonly label: string; readonly actionId: string }[] =
  GRADE_ORDER.map((value, index) => ({ value, label: GRADE_LABELS[value], actionId: GRADE_ACTION_IDS[index]! }))

/** `studyReveal.override` (R) presses "I was right" while it is shown; never from a text field. */
const useOverrideShortcut = (onOverride: (() => void) | undefined): void => {
  const { key: keyFor } = useKeybindings()
  useEffect(() => {
    if (onOverride === undefined) return
    const handler = (event: KeyboardEvent) => {
      if (event.repeat || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
        return
      if (!matchesBinding(keyFor('studyReveal.override'), event)) return
      event.preventDefault()
      onOverride()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onOverride, keyFor])
}

interface RevealPanelProps {
  readonly card: StudyCard
  readonly attempt: Attempt
  readonly correct: boolean
  readonly onGrade: (grade: Grade) => void
  /** Settings.selfRatingPromptEnabled: show Again/Hard/Good/Easy, else a single Continue with a derived grade. */
  readonly selfRatingEnabled: boolean
  /** `null` when Settings.selfExplanationEnabled is off — hides the prompt entirely. */
  readonly selfExplanation: string | null
  readonly onSelfExplanationChange: (value: string) => void
  /**
   * "I was right": the learner overrides an Incorrect verdict (a typo, "d" for "D (Denominator)", a
   * synonym). Shown bottom-right of the card on every Incorrect reveal; `studyReveal.override` (R) presses it.
   */
  readonly onOverride?: (() => void) | undefined
  /** Optional control pinned 5px under the card's bottom-LEFT corner (Learn's End session). */
  readonly cornerStart?: ReactNode
  /** Extra content that belongs on the same card, below the grade controls (Learn's "what happens next" hint). */
  readonly children?: ReactNode
}

/**
 * Reveal step: the card plus, BELOW it (outside the panel, so it stays put), Continue. The card is rendered AS the panel (the `.illuminated-panel` itself): its border turns green or red
 * so right/wrong reads at a glance, instead of a ring on an inner div. Immediate feedback, then either the learner's own Again/Hard/
 * Good/Easy rating (setting on; biased toward "Again" when the auto-grade came
 * back wrong, per standard Anki/FSRS UX) or a single Continue that submits the
 * grade derived from correctness (setting off, the default).
 */
export const RevealPanel = ({
  card,
  attempt,
  correct,
  onGrade,
  selfRatingEnabled,
  selfExplanation,
  onSelfExplanationChange,
  onOverride,
  cornerStart,
  children,
}: RevealPanelProps) => {
  const yourAnswer = attemptLabel(card.content, attempt)
  const correctAnswer = correctAnswerLabel(card.content, attempt)
  const suggestedGrade: Grade = correct ? 'good' : 'again'
  const selfExplanationId = useId()
  const { key: keyFor } = useKeybindings()

  // Arrow-style navigation across the grade buttons, starting on the suggested one (which is autoFocused).
  const [gradeIndex, setGradeIndex] = useState(() =>
    GRADE_VALUES.findIndex((option) => option.value === suggestedGrade),
  )
  const gradeRef = useRef<HTMLDivElement>(null)
  const confirmGrade = useCallback(
    (index: number) => {
      const option = GRADE_VALUES[index]
      if (option !== undefined) onGrade(option.value)
    },
    [onGrade],
  )
  useOptionNavigation({
    count: GRADE_VALUES.length,
    index: gradeIndex,
    onIndexChange: setGradeIndex,
    onConfirm: confirmGrade,
    orientation: 'horizontal',
    enabled: selfRatingEnabled,
    containerRef: gradeRef,
  })

  const override = !correct ? onOverride : undefined
  useOverrideShortcut(override)

  return (
    <>
      {/* The card plus "I was right" pinned 5px under its bottom-right corner. The stack does not
          scroll (the panel does), so the button stays put however long the card's content is. */}
      <div className="review-card-stack">
        {/* Anchor for the corner buttons: same box as the card, but it does not scroll. */}
        <div className="review-card-anchor">
          <Legible
            className={
              correct
                ? 'illuminated-panel study-panel review-reveal is-correct'
                : 'illuminated-panel study-panel review-reveal is-incorrect'
            }
          >
            <p
              role="status"
              className={correct ? 'review-result is-correct' : 'review-result is-incorrect'}
              data-testid={TESTIDS.studyResult}
            >
              {correct ? 'Correct' : 'Incorrect'}
            </p>
            <Legible>
              {card.content.kind === 'image-occlusion' && attempt.kind === 'image-occlusion' && (
                <ImageOcclusionReveal
                  prompt={card.prompt}
                  content={card.content}
                  targetRegionId={attempt.targetRegionId}
                />
              )}
              {!correct && yourAnswer !== '' && <p className="review-your-answer">Your answer: {yourAnswer}</p>}
              {!correct && (
                <p className="review-correct-answer">
                  <MathText text={correctAnswer} />
                </p>
              )}
              {card.content.kind === 'short-answer' && (
                <CardImage image={card.content.answerImage} alt="" className="review-answer-image" />
              )}
              {card.explanation !== null && (
                <p className="review-explanation">
                  <MathText text={card.explanation} />
                </p>
              )}
              {card.sourceRef !== null && <p className="review-source">Source: {card.sourceRef}</p>}
              {selfExplanation !== null && (
                <div className="review-self-explanation">
                  <label htmlFor={selfExplanationId}>Why is that the correct answer? (optional)</label>
                  <textarea
                    id={selfExplanationId}
                    data-testid={TESTIDS.studySelfExplanation}
                    value={selfExplanation}
                    onChange={(event) => onSelfExplanationChange(event.target.value)}
                    rows={2}
                  />
                </div>
              )}
            </Legible>
            {selfRatingEnabled && (
              <fieldset className="review-grade">
                <legend>How well did you recall this?</legend>
                <div ref={gradeRef} className="grade-options">
                  {GRADE_VALUES.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      autoFocus={option.value === suggestedGrade}
                      data-testid={GRADE_TESTIDS[option.value]}
                      className={option.value === suggestedGrade ? 'grade-button is-suggested' : 'grade-button'}
                      onClick={() => onGrade(option.value)}
                      onFocus={() => setGradeIndex(GRADE_VALUES.indexOf(option))}
                      {...{ [NAV_OPTION_ATTRIBUTE]: '' }}
                    >
                      {option.label} <span className="grade-key">({keyFor(option.actionId)})</span>
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
            {children}
          </Legible>
          {cornerStart !== undefined && <div className="review-corner-start">{cornerStart}</div>}
          {override !== undefined && (
            <button
              type="button"
              className="review-override-button"
              data-testid={TESTIDS.studyOverride}
              onClick={override}
            >
              I was right <span className="grade-key">({keyFor('studyReveal.override')})</span>
            </button>
          )}
        </div>
        {!selfRatingEnabled && (
          <div className="study-continue">
            <button
              type="button"
              autoFocus
              data-testid={TESTIDS.studyContinue}
              onClick={() => onGrade(derivedGrade(correct))}
            >
              Continue
            </button>
          </div>
        )}
      </div>
    </>
  )
}
