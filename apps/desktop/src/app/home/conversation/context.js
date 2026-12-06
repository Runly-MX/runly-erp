// What a Home conversation offers the readers embedded in its messages (attachments, temporary recognition).
// Outside a conversation (no provider) they behave as in Home 2.x.
import { createContext, useContext } from "react";

export const HomeConversationContext = createContext(null);
export const useHomeConversationContext = () => useContext(HomeConversationContext);
