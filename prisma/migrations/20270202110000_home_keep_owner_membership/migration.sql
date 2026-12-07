-- Home 3 Block C: a person's Home conversations are their own history, readable without any chat permission (the
-- Home router never checks chat.*). Losing chat.conversations.read used to end their membership of them too, so a
-- role change made the whole Home history disappear. Home conversations are now left out of that prune; what the
-- person may still see inside them is decided per message by their current access (historical results restricted).
CREATE OR REPLACE FUNCTION public.runly_prune_membership_access() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.chat_conversation_members m SET left_at = now()
    FROM public.chat_conversations c, public.user_profile u
    WHERE c.id = m.conversation_id AND u.id = m.user_id
      AND m.left_at IS NULL AND NOT m.external_access AND NOT u.is_bot
      AND c.surface IS DISTINCT FROM 'home'
      AND NOT public.runly_member_active(c.company_id, m.user_id, 'chat.conversations.read');
  DELETE FROM public.note_shares s USING public.notes n
    WHERE n.id = s.note_id AND NOT s.external_access
      AND NOT public.runly_member_active(n.company_id, s.shared_with_user_id, 'notes.notes.read');
  DELETE FROM public.calendar_share s USING public.calendar_calendar c
    WHERE c.id = s.calendar_id AND c.company_id IS NOT NULL
      AND NOT public.runly_member_active(c.company_id, s.user_id);
  DELETE FROM public.project_member m USING public.project p
    WHERE p.id = m.project_id AND NOT public.runly_member_active(p.company_id, m.user_id, 'projects.project.read');
  UPDATE public.notification_delivery d SET status = 'failed', last_error = 'Access revoked'
    FROM public.notification n WHERE n.id = d.notification_id AND d.status IN ('queued', 'sending')
      AND NOT public.runly_member_active(n.company_id, n.user_id);
  RETURN NULL;
END $$;
