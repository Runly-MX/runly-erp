import test from "node:test";
import assert from "node:assert/strict";
import { END_SLACK_PX, isAtEnd, prependedTop } from "../useStickToBottom.js";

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
