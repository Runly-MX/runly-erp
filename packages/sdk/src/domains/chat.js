export function createChatDomain(request, withAuthHeaders, toQueryString, requestBlob) {
  return {
    // ----------------------------------------------------------------
    // Conversations (internal)
    // ----------------------------------------------------------------
    listConversations: (params, token) =>
      request(`/chat/conversations${toQueryString(params)}`, {
        headers: withAuthHeaders(token),
      }),

    archiveConversation: (conversationId, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/archive`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({}),
      }),

    unarchiveConversation: (conversationId, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/unarchive`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({}),
      }),

    // Pin / unpin to the top of the caller's own conversation list.
    pinConversation: (conversationId, pinned, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/pin`, {
        method: "PATCH",
        headers: withAuthHeaders(token),
        body: JSON.stringify({ pinned }),
      }),

    // "Eliminar chat" for a direct conversation — hides it from the caller's
    // list until a new message resurfaces it. Rejected for channels/groups.
    hideConversation: (conversationId, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/hide`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({}),
      }),

    createConversation: (data, token) =>
      request("/chat/conversations", {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    getConversation: (id, token) =>
      request(`/chat/conversations/${encodeURIComponent(id)}`, {
        headers: withAuthHeaders(token),
      }),

    updateConversation: (id, data, token) =>
      request(`/chat/conversations/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    deleteConversation: (id, token) =>
      request(`/chat/conversations/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: withAuthHeaders(token),
      }),

    createChannel: (data, token) =>
      request("/chat/channels", {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    listChannelDirectory: (params, token) =>
      request(`/chat/channels/directory${toQueryString(params)}`, {
        headers: withAuthHeaders(token),
      }),

    // module: e.g. "runly.projects". entityId: the linked record's id.
    // Returns { data: primary | null, channels: [...], primaryId } — a record
    // can own several channels; only those the caller can see are listed.
    getLinkedChannel: (module, entityId, token) =>
      request(`/chat/channels/linked${toQueryString({ module, entityId })}`, {
        headers: withAuthHeaders(token),
      }),

    joinChannel: (conversationId, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/join`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({}),
      }),

    // Buttons on interactive messages.
    performMessageAction: (messageId, actionId, token) =>
      request(`/chat/messages/${encodeURIComponent(messageId)}/actions/${encodeURIComponent(actionId)}`, { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify({}) }),

    // Slash commands that run on the server.
    runCommand: (data, token) =>
      request("/chat/commands/run", { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data) }),

    // Saved messages and reminders.
    listSaved: (token) => request("/chat/saved", { headers: withAuthHeaders(token) }),
    saveMessage: (messageId, data, token) =>
      request(`/chat/messages/${encodeURIComponent(messageId)}/save`, { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data ?? {}) }),
    updateSavedMessage: (messageId, data, token) =>
      request(`/chat/messages/${encodeURIComponent(messageId)}/save`, { method: "PATCH", headers: withAuthHeaders(token), body: JSON.stringify(data ?? {}) }),
    unsaveMessage: (messageId, token) =>
      request(`/chat/messages/${encodeURIComponent(messageId)}/save`, { method: "DELETE", headers: withAuthHeaders(token) }),

    // What is addressed to the person (mentions, thread replies, reactions, invitations).
    getActivity: (token) => request("/work/activity", { headers: withAuthHeaders(token) }),

    // Per-person sidebar organization (sections, collapsed state, filter).
    getSidebar: (token) => request("/chat/sidebar", { headers: withAuthHeaders(token) }),
    saveSidebar: (data, token) =>
      request("/chat/sidebar", { method: "PUT", headers: withAuthHeaders(token), body: JSON.stringify(data) }),

    // Integrations that post into a channel through a secret webhook URL.
    listChannelIntegrations: (conversationId, token) =>
      request(`/chat/channels/${encodeURIComponent(conversationId)}/integrations`, { headers: withAuthHeaders(token) }),

    createChannelIntegration: (conversationId, data, token) =>
      request(`/chat/channels/${encodeURIComponent(conversationId)}/integrations`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    updateChannelIntegration: (conversationId, integrationId, data, token) =>
      request(`/chat/channels/${encodeURIComponent(conversationId)}/integrations/${encodeURIComponent(integrationId)}`, {
        method: "PATCH",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    rotateChannelIntegration: (conversationId, integrationId, token) =>
      request(`/chat/channels/${encodeURIComponent(conversationId)}/integrations/${encodeURIComponent(integrationId)}/rotate`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({}),
      }),

    deleteChannelIntegration: (conversationId, integrationId, token) =>
      request(`/chat/channels/${encodeURIComponent(conversationId)}/integrations/${encodeURIComponent(integrationId)}`, {
        method: "DELETE",
        headers: withAuthHeaders(token),
      }),

    listChannelRoles: (conversationId, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/roles`, {
        headers: withAuthHeaders(token),
      }),

    createChannelRole: (conversationId, data, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/roles`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    updateChannelRole: (conversationId, roleId, data, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/roles/${encodeURIComponent(roleId)}`, {
        method: "PATCH",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    deleteChannelRole: (conversationId, roleId, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/roles/${encodeURIComponent(roleId)}`, {
        method: "DELETE",
        headers: withAuthHeaders(token),
      }),

    assignMemberRole: (conversationId, memberId, roleId, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(memberId)}/role`, {
        method: "PATCH",
        headers: withAuthHeaders(token),
        body: JSON.stringify({ roleId }),
      }),

    // ----------------------------------------------------------------
    // Messages (internal)
    // ----------------------------------------------------------------
    listMessages: (conversationId, params, token) =>
      request(
        `/chat/conversations/${encodeURIComponent(conversationId)}/messages${toQueryString(params)}`,
        { headers: withAuthHeaders(token) },
      ),

    // Fuzzy message search. `params`: { q, conversationId?, limit?, offset? }.
    // Omit conversationId for a global search across the caller's conversations.
    searchMessages: (params, token) =>
      request(`/chat/search/messages${toQueryString(params)}`, {
        headers: withAuthHeaders(token),
      }),

    // "Info del mensaje": Enviado + Visto por (per-member timestamps).
    getMessageReceipt: (messageId, token) =>
      request(`/chat/messages/${encodeURIComponent(messageId)}/receipt`, {
        headers: withAuthHeaders(token),
      }),

    // `data` may include `replyToMessageId` (uuid) — the message this one
    // quotes (WhatsApp-style inline reply). Independent of `threadRootId`.
    sendMessage: (conversationId, data, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/messages`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    editMessage: (messageId, data, token) =>
      request(`/chat/messages/${encodeURIComponent(messageId)}`, {
        method: "PATCH",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    // Re-send messages (body + a copy of their attachments) into each target
    // conversation. `payload`: { messageIds: uuid[], targetConversationIds: uuid[] }.
    forwardMessages: (payload, token) =>
      request(`/chat/messages/forward`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify(payload),
      }),

    deleteMessage: (messageId, token) =>
      request(`/chat/messages/${encodeURIComponent(messageId)}`, {
        method: "DELETE",
        headers: withAuthHeaders(token),
      }),

    deleteAttachment: (attachmentId, token) =>
      request(`/chat/attachments/${encodeURIComponent(attachmentId)}`, {
        method: "DELETE",
        headers: withAuthHeaders(token),
      }),

    pinMessage: (messageId, pinned, token) =>
      request(`/chat/messages/${encodeURIComponent(messageId)}/pin`, {
        method: "PATCH",
        headers: withAuthHeaders(token),
        body: JSON.stringify({ pinned }),
      }),

    listPinnedMessages: (conversationId, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/pinned-messages`, {
        headers: withAuthHeaders(token),
      }),

    getThread: (messageId, token) =>
      request(`/chat/messages/${encodeURIComponent(messageId)}/thread`, {
        headers: withAuthHeaders(token),
      }),

    searchEntities: (entityType, q, token, limit = 15) =>
      request(`/chat/entities/search${toQueryString({ entityType, q, limit })}`, { headers: withAuthHeaders(token) }),

    previewEntity: (entityType, recordId, token) =>
      request(`/chat/entities/preview${toQueryString({ entityType, recordId })}`, { headers: withAuthHeaders(token) }),

    entityAttachments: (entityType, recordId, token) =>
      request(`/chat/entities/attachments${toQueryString({ entityType, recordId })}`, { headers: withAuthHeaders(token) }),

    toggleReaction: (messageId, emoji, token, { attachmentId } = {}) =>
      request(`/chat/messages/${encodeURIComponent(messageId)}/reactions`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({ emoji, attachmentId: attachmentId ?? null }),
      }),

    markRead: (conversationId, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/read`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({}),
      }),

    // ----------------------------------------------------------------
    // Members (internal)
    // ----------------------------------------------------------------
    addMembers: (conversationId, data, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/members`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    removeMember: (conversationId, userId, token) =>
      request(
        `/chat/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(userId)}`,
        {
          method: "DELETE",
          headers: withAuthHeaders(token),
        },
      ),

    // ----------------------------------------------------------------
    // Attachments (internal)
    // ----------------------------------------------------------------
    presignAttachment: (data, token) =>
      request("/chat/attachments/presign", {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    // Cross-chat "Multimedia": type = media | documents | audio | links.
    // Metadata only — sign each file with getAttachmentSignedUrl on demand.
    listMedia: ({ type = "media", cursor = null, limit = 40, q = "" } = {}, token) =>
      request(`/chat/media${toQueryString({ type, cursor: cursor || undefined, limit, q: q || undefined })}`, {
        headers: withAuthHeaders(token),
      }),

    getAttachmentSignedUrl: (attachmentId, token, options = {}) =>
      request(`/chat/attachments/${encodeURIComponent(attachmentId)}/signed-url${toQueryString({ variant: options.variant })}`, {
        headers: withAuthHeaders(token),
      }),

    // Full-resolution avatar for a member of a conversation the caller shares.
    getMemberAvatarSignedUrl: (conversationId, userId, token, options = {}) =>
      request(
        `/chat/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(userId)}/avatar/signed-url${toQueryString({ variant: options.variant })}`,
        { headers: withAuthHeaders(token) },
      ),

    // Mint a WOPI/Office editor session for a chat attachment.
    createAttachmentOfficeSession: (attachmentId, mode = "auto", token) =>
      request(`/chat/attachments/${encodeURIComponent(attachmentId)}/office/session`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({ mode }),
        onlineOnly: true,
      }),

    // ----------------------------------------------------------------
    // Conversation profile / moderation (internal)
    // ----------------------------------------------------------------
    muteConversation: (conversationId, muted, token) =>
      request(`/chat/conversations/${encodeURIComponent(conversationId)}/mute`, {
        method: "PATCH",
        headers: withAuthHeaders(token),
        body: JSON.stringify({ muted }),
      }),

    getBlockStatus: (userId, token) =>
      request(`/chat/users/${encodeURIComponent(userId)}/block-status`, {
        headers: withAuthHeaders(token),
      }),

    blockUser: (userId, token) =>
      request(`/chat/users/${encodeURIComponent(userId)}/block`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({}),
      }),

    unblockUser: (userId, token) =>
      request(`/chat/users/${encodeURIComponent(userId)}/block`, {
        method: "DELETE",
        headers: withAuthHeaders(token),
      }),

    getGroupsInCommon: (userId, token) =>
      request(`/chat/users/${encodeURIComponent(userId)}/groups-in-common`, {
        headers: withAuthHeaders(token),
      }),

    createReport: (payload, token) =>
      request("/chat/reports", {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify(payload),
      }),

    listReports: (query, token) =>
      request(`/chat/reports${toQueryString(query)}`, {
        headers: withAuthHeaders(token),
      }),

    resolveReport: (reportId, action, token) =>
      request(`/chat/reports/${encodeURIComponent(reportId)}/resolve`, {
        method: "PATCH",
        headers: withAuthHeaders(token),
        body: JSON.stringify({ action }),
      }),

    // ----------------------------------------------------------------
    // External inbox (operators)
    // ----------------------------------------------------------------
    listExternalInbox: (params, token) =>
      request(`/chat/external/inbox${toQueryString(params)}`, {
        headers: withAuthHeaders(token),
      }),

    listExternalMessages: (conversationId, params, token) =>
      request(
        `/chat/external/${encodeURIComponent(conversationId)}/messages${toQueryString(params)}`,
        { headers: withAuthHeaders(token) },
      ),

    sendExternalMessage: (conversationId, data, token) =>
      request(`/chat/external/${encodeURIComponent(conversationId)}/messages`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    sendExternalTyping: (conversationId, token) =>
      request(`/chat/external/${encodeURIComponent(conversationId)}/typing`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({}),
      }),

    deleteExternalMessage: (conversationId, messageId, token) =>
      request(
        `/chat/external/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
        { method: "DELETE", headers: withAuthHeaders(token) },
      ),

    assignOperator: (conversationId, data, token) =>
      request(`/chat/external/${encodeURIComponent(conversationId)}/assign`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    closeExternal: (conversationId, token) =>
      request(`/chat/external/${encodeURIComponent(conversationId)}/close`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({}),
      }),

    markExternalRead: (conversationId, token) =>
      request(`/chat/external/${encodeURIComponent(conversationId)}/read`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({}),
      }),

    toggleAvailability: (available, token) =>
      request("/chat/availability", {
        method: "PATCH",
        headers: withAuthHeaders(token),
        body: JSON.stringify({ available }),
      }),

    listTemplates: (token) =>
      request("/chat/templates", { headers: withAuthHeaders(token) }),

    createTemplate: (data, token) =>
      request("/chat/templates", {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    updateTemplate: (templateId, data, token) =>
      request(`/chat/templates/${encodeURIComponent(templateId)}`, {
        method: "PATCH",
        headers: withAuthHeaders(token),
        body: JSON.stringify(data),
      }),

    deleteTemplate: (templateId, token) =>
      request(`/chat/templates/${encodeURIComponent(templateId)}`, {
        method: "DELETE",
        headers: withAuthHeaders(token),
      }),

    recordTemplateUse: (templateId, token) =>
      request(`/chat/templates/${encodeURIComponent(templateId)}/use`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({}),
      }),

    assignOperator: (conversationId, userId, token) =>
      request(`/chat/external/${encodeURIComponent(conversationId)}/assign`, {
        method: "POST",
        headers: withAuthHeaders(token),
        body: JSON.stringify({ userId }),
      }),

    listAvailableOperators: (token) =>
      request("/chat/operators/available", { headers: withAuthHeaders(token) }),

    // ----------------------------------------------------------------
    // Guest / Public (no auth token)
    // ----------------------------------------------------------------
    createGuestSession: (data) =>
      request("/public/chat/session", {
        method: "POST",
        body: JSON.stringify(data),
      }),

    getGuestSession: (token) =>
      request(`/public/chat/session/${encodeURIComponent(token)}`),

    sendGuestMessage: (sessionToken, data) =>
      request(`/public/chat/session/${encodeURIComponent(sessionToken)}/messages`, {
        method: "POST",
        body: JSON.stringify(data),
      }),

    listGuestMessages: (sessionToken, params) =>
      request(
        `/public/chat/session/${encodeURIComponent(sessionToken)}/messages${toQueryString(params)}`,
      ),

    closeGuestSession: (sessionToken) =>
      request(`/public/chat/session/${encodeURIComponent(sessionToken)}/close`, {
        method: "POST",
        body: JSON.stringify({}),
      }),

    // ----------------------------------------------------------------
    // MirAI (AI assistant) — Spec 1
    // ----------------------------------------------------------------
    mirai: {
      ensure: (token) => request("/chat/mirai", { headers: withAuthHeaders(token) }),
      status: (token) => request("/chat/mirai/status", { headers: withAuthHeaders(token) }),
      // Spec 2 — private assistant panel scoped to one conversation.
      panel: (conversationId, token) =>
        request(`/chat/mirai/panel/${encodeURIComponent(conversationId)}`, { headers: withAuthHeaders(token) }),
      panelSend: (conversationId, data, token) =>
        request(`/chat/mirai/panel/${encodeURIComponent(conversationId)}/messages`, {
          method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data),
        }),
      panelClear: (conversationId, token) =>
        request(`/chat/mirai/panel/${encodeURIComponent(conversationId)}`, {
          method: "DELETE", headers: withAuthHeaders(token),
        }),
      // Sidebar v2 — the caller's MirAI conversations.
      threads: (token) => request("/chat/mirai/threads", { headers: withAuthHeaders(token) }),
      createThread: (token) =>
        request("/chat/mirai/threads", { method: "POST", headers: withAuthHeaders(token) }),
      renameThread: (id, title, token) =>
        request(`/chat/mirai/threads/${encodeURIComponent(id)}`, {
          method: "PATCH", headers: withAuthHeaders(token), body: JSON.stringify({ title }),
        }),
      deleteThread: (id, token) =>
        request(`/chat/mirai/threads/${encodeURIComponent(id)}`, { method: "DELETE", headers: withAuthHeaders(token) }),
      // "Detener": stops the running reply of one of the caller's MirAI conversations.
      // `companyId`: cancel on behalf of the company the turn started in (it may no longer be active).
      cancelTurn: (id, token, { companyId } = {}) =>
        request(`/chat/mirai/threads/${encodeURIComponent(id)}/cancel`, {
          method: "POST",
          headers: { ...withAuthHeaders(token), ...(companyId ? { "X-Runly-Company-Id": companyId } : {}) },
          ...(companyId ? { allowCompanyChange: true } : {}),
        }),
      // MirAI action proposals — confirmed by the user on a card.
      proposal: (id, token) =>
        request(`/chat/mirai/proposals/${encodeURIComponent(id)}`, { headers: withAuthHeaders(token) }),
      confirmProposal: (id, token) =>
        request(`/chat/mirai/proposals/${encodeURIComponent(id)}/confirm`, { method: "POST", headers: withAuthHeaders(token) }),
      cancelProposal: (id, token) =>
        request(`/chat/mirai/proposals/${encodeURIComponent(id)}/cancel`, { method: "POST", headers: withAuthHeaders(token) }),
    },

    // ----------------------------------------------------------------
    // "Leer en voz alta" — permission-free, any message in any conversation
    // (not MirAI-specific despite the route living under /chat/mirai/tts,
    // which is a historical implementation detail, not part of this
    // capability's own contract).
    // ----------------------------------------------------------------
    // Open Graph preview of a URL pasted in a message ({ data: null } when the
    // page has no usable metadata or can't be fetched).
    linkPreview: (url, token) =>
      request(`/chat/link-preview?url=${encodeURIComponent(url)}`, { headers: withAuthHeaders(token) }),
    tts: {
      status: (token) => request("/chat/tts/status", { headers: withAuthHeaders(token) }),
      // Returns a Blob (audio/wav), not JSON, hence requestBlob instead of request.
      speak: (text, token) =>
        requestBlob("/chat/mirai/tts", {
          method: "POST",
          headers: { ...withAuthHeaders(token), "content-type": "application/json" },
          body: JSON.stringify({ text }),
        }),
    },
  };
}
