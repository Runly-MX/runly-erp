import test from "node:test";
import assert from "node:assert/strict";
import { END_SLACK_PX, isAtEnd, nextStick, prependedTop } from "../useStickToBottom.js";

test("isAtEnd: within the slack counts as the end, reading older content does not", () => {
  assert.equal(isAtEnd({ scrollTop: 900, scrollHeight: 1500, clientHeight: 600 }), true);
  assert.equal(isAtEnd({ scrollTop: 900 - END_SLACK_PX, scrollHeight: 1500, clientHeight: 600 }), true);
  assert.equal(isAtEnd({ scrollTop: 900 - END_SLACK_PX - 1, scrollHeight: 1500, clientHeight: 600 }), false);
  assert.equal(isAtEnd({ scrollTop: 0, scrollHeight: 400, clientHeight: 600 }), true, "short content is always at the end");
});

test("prependedTop: older messages added above keep the same content under the reader", () => {
  assert.equal(prependedTop({ scrollTop: 40, scrollHeight: 2000 }, { scrollTop: 40, scrollHeight: 3200 }), 1240);
  assert.equal(prependedTop({ scrollTop: 0, scrollHeight: 1000 }, { scrollTop: 0, scrollHeight: 1000 }), 0);
});

test("only the reader moving up stops following; our own jump read after growth does not", () => {
  assert.equal(nextStick({ stick: true, prevTop: 500, top: 900, atEnd: false }), true);
  assert.equal(nextStick({ stick: true, prevTop: 900, top: 899, atEnd: false }), false);
  assert.equal(nextStick({ stick: false, prevTop: 100, top: 300, atEnd: false }), false);
  assert.equal(nextStick({ stick: false, prevTop: 100, top: 300, atEnd: true }), true);
  // the browser clamping scrollTop (a card shrinking and growing back) is not the reader
  assert.equal(nextStick({ stick: true, prevTop: 3030, top: 2870, atEnd: false, byUser: false }), true);
});
