import { test, expect } from 'vitest';
import { decideAutoSave, decideClassification } from '../../dist/policy.js';
import { DEFAULT_SETTINGS } from '../../dist/storage.js';

const base = {folderId:'topic',fallbackFolderId:'review',confidence:0.93,fallback:false,autoSaveThreshold:0.95};
test('classification and automatic save use independent thresholds', () => {
  const classification = decideClassification({recommendedFolderId:'topic',fallbackFolderId:'review',confidence:0.93,minConfidence:0.85});
  expect(classification).toMatchObject({targetFolderId:'topic',fallback:false,fallbackReason:null});
  expect(decideAutoSave(base)).toEqual({targetFolderId:'review',autoSaveBlockReason:'SCORE_BELOW_AUTOSAVE'});
  expect(DEFAULT_SETTINGS.autoSaveThreshold).toBe(0.95);
});
test.each([
  [0.95,false,'topic',null], [1,false,'topic',null],
  [0.949999,false,'review','SCORE_BELOW_AUTOSAVE'],
  [0,false,'review','SCORE_BELOW_AUTOSAVE'],
  [1,true,'review','CLASSIFICATION_FALLBACK'],
  [0,true,'review','CLASSIFICATION_FALLBACK']
])('automatic-save boundary score=%s fallback=%s', (confidence,fallback,targetFolderId,autoSaveBlockReason) => {
  expect(decideAutoSave({...base,confidence,fallback})).toEqual({targetFolderId,autoSaveBlockReason});
});
test('automatic-save decision does not mutate recommendation and permits zero threshold', () => {
  const input = Object.freeze({...base,confidence:0,autoSaveThreshold:0});
  expect(decideAutoSave(input)).toEqual({targetFolderId:'topic',autoSaveBlockReason:null});
  expect(input.folderId).toBe('topic');
});
test.each([NaN,Infinity,-Infinity,-0.1,1.1,'0.95',null,undefined])('invalid score %s fails closed', confidence => {
  expect(() => decideAutoSave({...base,confidence})).toThrow();
});
test.each([NaN,Infinity,-0.1,1.1,'0.95',null,undefined])('invalid autosave threshold %s fails closed', autoSaveThreshold => {
  expect(() => decideAutoSave({...base,autoSaveThreshold})).toThrow();
});
test.each([{folderId:''},{fallbackFolderId:''},{fallback:'false'}])('invalid metadata %j fails closed', patch => {
  expect(() => decideAutoSave({...base,...patch})).toThrow();
});
