import test from 'node:test'
import assert from 'node:assert/strict'

import {
  EvaluationRejectReason,
  checkIfSalarySuit,
  evaluateJobEligibility,
  evaluateJobForListSkip
} from '../packages/geek-auto-start-chat-with-boss/evaluation.mjs'
import {
  JobDetailRegExpMatchLogic,
  MarkAsNotSuitOp,
  SalaryCalculateWay
} from '../packages/sqlite-plugin/dist/enums.js'

const salaryConfig = {
  expectSalaryLow: 9,
  expectSalaryHigh: 20,
  expectSalaryCalculateWay: SalaryCalculateWay.MONTH_SALARY
}

const combinedMatching = {
  enabled: true,
  includeKeywords: {
    title: ['AI'],
    positionType: [],
    description: ['AI']
  },
  excludeKeywords: {
    title: ['Java'],
    positionType: ['Java'],
    description: []
  },
  requireCoreFieldHit: true,
  coreFields: ['title', 'positionType'],
  scoreThreshold: 1,
  fieldWeights: {
    title: 1,
    positionType: 1,
    description: 1,
    regex: 0.5
  }
}

const eligibilityConfig = {
  ...salaryConfig,
  expectSalaryNotMatchStrategy: MarkAsNotSuitOp.NO_OP,
  expectJobNameRegExpStr: 'AI',
  expectJobTypeRegExpStr: '',
  expectJobDescRegExpStr: 'AI',
  jobDetailRegExpMatchLogic: JobDetailRegExpMatchLogic.EVERY,
  jobNotMatchStrategy: MarkAsNotSuitOp.NO_OP,
  combinedMatching
}

test('salary must be fully inside expected monthly range', () => {
  assert.equal(checkIfSalarySuit('12-15K', salaryConfig).suit, true)
  assert.deepEqual(
    checkIfSalarySuit('20-40K·13薪', salaryConfig),
    { suit: false, reason: 'not_fully_within_expected_range' }
  )
  assert.deepEqual(
    checkIfSalarySuit('5-10K', salaryConfig),
    { suit: false, reason: 'not_fully_within_expected_range' }
  )
})

test('Java in title is a hard detail rejection and list-stage skip', () => {
  const detailResult = evaluateJobEligibility({
    jobInfo: {
      jobName: 'Java开发工程师（AI应用方向）',
      positionName: '后端开发',
      postDescription: 'AI Agent'
    },
    salaryDesc: '12-15K'
  }, eligibilityConfig)

  assert.equal(detailResult.eligible, false)
  assert.equal(detailResult.reasons.includes(EvaluationRejectReason.EXCLUSION_KEYWORD_HIT), true)
  assert.deepEqual(detailResult.signals.exclusionKeywordHit, {
    field: 'title',
    keyword: 'Java'
  })

  const listResult = evaluateJobForListSkip({
    jobName: 'Java开发工程师（AI应用方向）',
    positionName: '后端开发',
    salaryDesc: '12-15K'
  }, eligibilityConfig)

  assert.equal(listResult.shouldSkip, true)
  assert.equal(listResult.reason, 'combined_exclusion_title')
})

test('Java in position type is also a hard list-stage skip when configured', () => {
  const result = evaluateJobForListSkip({
    jobName: 'AI开发工程师',
    positionName: 'Java',
    salaryDesc: '10-15K'
  }, eligibilityConfig)

  assert.equal(result.shouldSkip, true)
  assert.equal(result.reason, 'combined_exclusion_positionType')
})

test('description-only combined hit is rejected when core field hit is required', () => {
  const detailResult = evaluateJobEligibility({
    jobInfo: {
      jobName: '软件工程师',
      positionName: 'C#',
      postDescription: '负责 AI Agent 工作流和知识库集成'
    },
    salaryDesc: '12-15K'
  }, eligibilityConfig)

  assert.equal(detailResult.eligible, false)
  assert.equal(detailResult.reasons.includes(EvaluationRejectReason.CORE_FIELD_NOT_MATCH), true)
  assert.deepEqual(detailResult.signals.combinedCoreFieldNotMatch, {
    requiredFields: ['title', 'positionType']
  })
})
