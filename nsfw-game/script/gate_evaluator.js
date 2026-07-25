'use strict';

function uniqueStrings(values) {
  return [...new Set((values || []).map(String))];
}

function evaluateQualityGate(input) {
  input = input || {};
  const testResults = Array.isArray(input.testResults) ? input.testResults : [];
  const defects = Array.isArray(input.defects) ? input.defects.slice() : [];
  const requiredArtifacts = uniqueStrings(input.requiredArtifacts);
  const artifacts = uniqueStrings(input.artifacts);
  const availableArtifacts = new Set(artifacts);
  const missingArtifacts = requiredArtifacts.filter(artifact => !availableArtifacts.has(artifact));
  const assertionsPassed = testResults.reduce(
    (total, result) => total + Math.max(0, Number(result.assertionsPassed) || 0),
    0
  );
  const assertionsFailed = testResults.reduce(
    (total, result) => total + Math.max(0, Number(result.assertionsFailed) || 0),
    0
  );
  const completePass = testResults.length > 0 && testResults.every(
    result => result && result.status === 'PASS' &&
      Math.max(0, Number(result.assertionsFailed) || 0) === 0
  );
  const blockerDefects = defects.filter(defect => defect && defect.severity === 'BLOCKER');
  const decision = completePass && assertionsFailed === 0 &&
    blockerDefects.length === 0 && missingArtifacts.length === 0
    ? 'PASS'
    : 'FAIL';

  return {
    milestone: input.milestone,
    testResults: testResults.slice(),
    assertionsPassed,
    assertionsFailed,
    defects,
    blockerDefects,
    requiredArtifacts,
    artifacts,
    missingArtifacts,
    decision,
    nextMilestoneUnlocked: decision === 'PASS'
  };
}

module.exports = {
  evaluateQualityGate
};
