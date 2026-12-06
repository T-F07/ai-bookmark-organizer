import { test, expect } from 'vitest';
import { decideClassification, createAliases, createLockedPolicy, validateRecommendations } from '../../dist/policy.js';
import { scanTree } from '../../dist/bookmarks.js';

const base={recommendedFolderId:'native-topic',fallbackFolderId:'native-review',confidence:0.93,minConfidence:0.85};
test.each([
  [0.85,false,'native-topic',null],
  [0.849999,false,'native-review','SCORE_BELOW_CLASSIFY'],
  [0.93,false,'native-topic',null],
  [0.99,true,'native-review','MODEL_AMBIGUOUS'],
  [0.2,true,'native-review','MODEL_AMBIGUOUS'],
  [0,false,'native-review','SCORE_BELOW_CLASSIFY'],
  [1,false,'native-topic',null]
])('decision uses strict threshold comparison: score=%s ambiguous=%s',(confidence,ambiguous,target,reason)=>{
  const result=decideClassification({...base,confidence,ambiguous});
  expect(result).toEqual({recommendedFolderId:base.recommendedFolderId,targetFolderId:target,confidence,fallback:reason!==null,fallbackReason:reason});
});
test('direct selection of the review folder is marked as fallback without changing its target',()=>{
  expect(decideClassification({...base,recommendedFolderId:base.fallbackFolderId})).toMatchObject({targetFolderId:base.fallbackFolderId,fallback:true,fallbackReason:'MODEL_CHOSE_REVIEW'});
});
test('decision preserves original recommendation, does not mutate input, and accepts zero threshold',()=>{
  const input=Object.freeze({...base,confidence:0,minConfidence:0});
  expect(decideClassification(input)).toMatchObject({recommendedFolderId:base.recommendedFolderId,targetFolderId:base.recommendedFolderId,fallback:false});
  expect(input).toEqual({...base,confidence:0,minConfidence:0});
  expect(decideClassification({...base,confidence:0.2})).toMatchObject({recommendedFolderId:base.recommendedFolderId,targetFolderId:base.fallbackFolderId});
});
test.each([NaN,Infinity,-Infinity,-0.01,1.01,'0.9',null,undefined])('invalid model score is rejected: %s',confidence=>{
  expect(()=>decideClassification({...base,confidence})).toThrow();
});
test.each([NaN,Infinity,-0.01,1.01,'0.85',null,undefined])('invalid threshold is rejected: %s',minConfidence=>{
  expect(()=>decideClassification({...base,minConfidence})).toThrow();
});
test.each([{recommendedFolderId:''},{fallbackFolderId:''},{recommendedFolderId:null},{ambiguous:'false'},{ambiguous:0}])('invalid decision metadata is rejected: %j',patch=>{
  expect(()=>decideClassification({...base,...patch})).toThrow();
});
test('existing B validator uses the decision and still blocks illegal identities',()=>{
  const tree=scanTree([{id:'root',title:'',children:[{id:'bar',title:'Bar',folderType:'bookmarks-bar',children:[{id:'topic',title:'Topic',children:[]},{id:'review',title:'Review',children:[]},{id:'source',title:'Source',url:'https://example.com/'}]}]}]);
  const policy=createLockedPolicy(tree,['topic'],'review',0.85),aliases=createAliases(tree.bookmarks,policy);
  expect(validateRecommendations([{bookmarkId:'b1',folderId:'f2',confidence:1}],tree,policy,aliases).moves[0]).toMatchObject({bookmarkId:'source',targetFolderId:'review',fallback:true});
  expect(()=>validateRecommendations([{bookmarkId:'b1',folderId:'native-unknown',confidence:1}],tree,policy,aliases)).toThrow();
  expect(validateRecommendations([],tree,policy,aliases)).toEqual({moves:[],missingIds:['source']});
});
