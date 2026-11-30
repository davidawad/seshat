import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInitialScheduling } from '../../lib/fsrs'
import { saveState } from '../../lib/storage'
import { SeshatProvider } from '../../lib/store'
import { TESTIDS } from '../../lib/testids'
import { type StudyCard, cardIdSchema, createEmptyAppState, setIdSchema } from '../../types'
import { LearnQuestion } from '../learn/LearnQuestion'
import { ReviewSession } from './ReviewSession'

afterEach(() => cleanup())

const setId = setIdSchema.parse('a1111111-1111-4111-8111-111111111111')
const cardId = cardIdSchema.parse('c1111111-1111-4111-8111-111111111111')

const card = (): StudyCard => {
  const now = new Date().toISOString()
  return {
    id: cardId,
    setId,
    prompt: 'Which term names the number below the fraction line?',
    promptImage: null,
    content: {
      kind: 'short-answer',
      answer: 'D (Denominator) -- The denominator is the number below the fraction line.',
      acceptableAnswers: [],
      answerImage: null,
    },
    explanation: null,
    sourceRef: null,
    tags: [],
    createdAt: now,
    updatedAt: now,
    scheduling: createInitialScheduling(new Date()),
  }
}

const seed = (selfRatingPromptEnabled = false) => {
  const state = createEmptyAppState()
  saveState({ ...state, settings: { ...state.settings, confidencePromptEnabled: false, selfRatingPromptEnabled } })
}

const renderStudy = () => {
  const onAdvance = vi.fn()
  render(
    <SeshatProvider>
      <ReviewSession card={card()} position={0} total={1} onAdvance={onAdvance} />
    </SeshatProvider>,
  )
  return onAdvance
}

describe('"I was right" override', () => {
  beforeEach(() => window.localStorage.clear())

  it('a bare choice letter ("d") is graded correct, with no override offered', async () => {
    seed()
    const user = userEvent.setup()
    renderStudy()
    await user.type(screen.getByTestId(TESTIDS.studyAnswerInput), 'd')
    await user.click(screen.getByTestId(TESTIDS.studyContinue))
    expect(screen.getByTestId(TESTIDS.studyResult)).toHaveTextContent('Correct')
    expect(screen.queryByTestId(TESTIDS.studyOverride)).toBeNull()
  })

  it('Study: shown on Incorrect, outside and after the card; clicking it advances as correct', async () => {
    seed()
    const user = userEvent.setup()
    const onAdvance = renderStudy()
    await user.type(screen.getByTestId(TESTIDS.studyAnswerInput), 'numerator')
    await user.click(screen.getByTestId(TESTIDS.studyContinue))
    const button = screen.getByTestId(TESTIDS.studyOverride)
    expect(button).toHaveTextContent('I was right (R)')
    expect(document.querySelector('.illuminated-panel')?.contains(button)).toBe(false)
    await user.click(button)
    expect(onAdvance).toHaveBeenCalledWith('good', true)
  })

  it('Study: the R key presses it', async () => {
    seed()
    const user = userEvent.setup()
    const onAdvance = renderStudy()
    await user.type(screen.getByTestId(TESTIDS.studyAnswerInput), 'numerator')
    await user.click(screen.getByTestId(TESTIDS.studyContinue))
    await user.keyboard('r')
    expect(onAdvance).toHaveBeenCalledWith('good', true)
  })

  it('Study with self-rating on: flips the verdict to Correct and lets the learner grade', async () => {
    seed(true)
    const user = userEvent.setup()
    const onAdvance = renderStudy()
    await user.type(screen.getByTestId(TESTIDS.studyAnswerInput), 'numerator')
    await user.click(screen.getByTestId(TESTIDS.studyContinue))
    await user.click(screen.getByTestId(TESTIDS.studyOverride))
    expect(onAdvance).not.toHaveBeenCalled()
    expect(screen.getByTestId(TESTIDS.studyResult)).toHaveTextContent('Correct')
    expect(screen.queryByTestId(TESTIDS.studyOverride)).toBeNull()
    await user.click(screen.getByTestId(TESTIDS.studyGradeEasy))
    expect(onAdvance).toHaveBeenCalledWith('easy', true)
  })

  it('Learn: overriding a wrong typed answer resolves it as correct', async () => {
    seed()
    const user = userEvent.setup()
    const onDone = vi.fn()
    render(
      <SeshatProvider>
        <LearnQuestion card={card()} cards={[card()]} stage="typed" onDone={onDone} />
      </SeshatProvider>,
    )
    await user.type(screen.getByTestId(TESTIDS.learnAnswerInput), 'numerator{Enter}')
    await user.click(screen.getByTestId(TESTIDS.studyOverride))
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ correct: true, grade: 'good' }))
  })

  it('Learn: not offered after "I don\'t know"', async () => {
    seed()
    const user = userEvent.setup()
    render(
      <SeshatProvider>
        <LearnQuestion card={card()} cards={[card()]} stage="typed" onDone={vi.fn()} />
      </SeshatProvider>,
    )
    await user.click(screen.getByTestId(TESTIDS.learnDontKnow))
    expect(screen.queryByTestId(TESTIDS.studyOverride)).toBeNull()
  })
})
