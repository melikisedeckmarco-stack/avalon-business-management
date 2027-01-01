import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Pin,
  Plus,
  Search,
  Send,
  Smile,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  CommunityPost,
  CommunityReactionType,
} from '../communityAndSpinTypes';
import {
  getOrCreatePublicVisitorId,
  loadSavedPublicAuthorName,
  savePublicAuthorName,
  usePublicLiveSocket,
} from '../hooks/usePublicLiveSocket';
import { useLanguage } from '../i18n';

interface PublicCommunityFeedProps {
  /** Optional authenticated staff fetcher for moderation (pin / delete) */
  staffAuthFetch?: (url: string, options?: RequestInit) => Promise<Response>;
  canModerate?: boolean;
  defaultAuthorName?: string;
  /** When true (e.g. inside Admin tab), renders inline directly instead of a launcher box */
  embedded?: boolean;
}

type FeedFilter = 'ALL' | 'PINNED' | 'POPULAR';

function formatRelativeTime(iso: string, isSw: boolean): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return isSw ? 'Sasa hivi' : 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return isSw ? `Dakika ${diffMin}` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return isSw ? `Saa ${diffHr}` : `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return isSw ? `Siku ${diffDay}` : `${diffDay}d ago`;
  return new Date(ts).toLocaleString('en-GB', {
    timeZone: 'Africa/Dar_es_Salaam',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AV';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

const REPLY_EMOJIS = [
  '😊', '😂', '❤️', '👍', '🙏', '🔥', '👏', '🎉',
  '👌', '💪', '💯', '✅', '⭐', '😢', '🤔', '😎',
];

const EMOJI_CATEGORIES = [
  {
    id: 'FACES',
    swLabel: 'Hisia',
    enLabel: 'Faces',
    emojis: [
      '😀', '😄', '😂', '🤣', '😍', '🥰', '😎', '🥳',
      '🤩', '😊', '😉', '🤗', '🤔', '😮', '😢', '🙏',
    ],
  },
  {
    id: 'GESTURES',
    swLabel: 'Ishara',
    enLabel: 'Reactions',
    emojis: [
      '👍', '👎', '👏', '🙌', '👌', '🤝', '💪', '✌️',
      '🤞', '❤️', '🧡', '💛', '💚', '💙', '🔥', '💯',
    ],
  },
  {
    id: 'BUSINESS',
    swLabel: 'Biashara',
    enLabel: 'More',
    emojis: [
      '🎉', '🏆', '💰', '💵', '🏪', '🛍️', '📦', '🚚',
      '📶', '⚡', '⭐', '🌟', '✅', '🚀', '👑', '🦅',
    ],
  },
] as const;

interface EmojiBurst {
  id: number;
  emoji: string;
  target: string;
  offsetPct: number;
}

function extractBurstEmojis(text: string): string[] {
  const matches = text.match(/\p{Extended_Pictographic}/gu);
  if (!matches || matches.length === 0) return [];
  const unique: string[] = [];
  for (const ch of matches) {
    if (!unique.includes(ch)) unique.push(ch);
    if (unique.length >= 4) break;
  }
  return unique;
}

export const PublicCommunityFeed: React.FC<PublicCommunityFeedProps> = ({
  staffAuthFetch,
  canModerate = false,
  defaultAuthorName = '',
  embedded = false,
}) => {
  const { lang, t } = useLanguage();
  const isSw = lang === 'sw';
  const visitorId = useMemo(() => getOrCreatePublicVisitorId(), []);

  const [modalOpen, setModalOpen] = useState(false);
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [authorName, setAuthorName] = useState<string>(
    () => defaultAuthorName || loadSavedPublicAuthorName()
  );
  const [message, setMessage] = useState('');
  const [posting, setPosting] = useState(false);

  const [feedFilter, setFeedFilter] = useState<FeedFilter>('ALL');
  const [feedSearch, setFeedSearch] = useState('');
  const [showAllPosts, setShowAllPosts] = useState(false);
  const [mobileComposerOpen, setMobileComposerOpen] = useState(false);

  const [expandedPostIds, setExpandedPostIds] = useState<Record<string, boolean>>({});
  const [replyOpenPostIds, setReplyOpenPostIds] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [commentSubmitting, setCommentSubmitting] = useState<Record<string, boolean>>({});

  const [postEmojiOpen, setPostEmojiOpen] = useState(false);
  const [emojiCategory, setEmojiCategory] = useState<(typeof EMOJI_CATEGORIES)[number]['id']>('FACES');
  const [openCommentEmojiPostId, setOpenCommentEmojiPostId] = useState<string | null>(null);
  const [bouncingKey, setBouncingKey] = useState<string | null>(null);
  const [emojiBursts, setEmojiBursts] = useState<EmojiBurst[]>([]);
  const [freshPostIds, setFreshPostIds] = useState<Record<string, boolean>>({});
  const [freshCommentIds, setFreshCommentIds] = useState<Record<string, boolean>>({});
  const [selectedPostIds, setSelectedPostIds] = useState<string[]>([]);
  const [confirmBulkDeletePosts, setConfirmBulkDeletePosts] = useState(false);
  const [deletingBulkPosts, setDeletingBulkPosts] = useState(false);
  const postTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const burstSeqRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    if (!modalOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [modalOpen]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  const scheduleTimeout = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((tId) => tId !== id);
      fn();
    }, ms);
    timersRef.current.push(id);
  };

  const spawnEmojiBursts = (target: string, emojis: string[]) => {
    if (emojis.length === 0) return;
    const total = emojis.length;
    const created: EmojiBurst[] = emojis.map((emoji, idx) => {
      burstSeqRef.current += 1;
      const spread = total === 1 ? 50 : 28 + (idx / (total - 1)) * 44;
      return {
        id: burstSeqRef.current,
        emoji,
        target,
        offsetPct: spread,
      };
    });
    const ids = new Set(created.map((b) => b.id));
    setEmojiBursts((prev) => [...prev, ...created]);
    scheduleTimeout(() => {
      setEmojiBursts((prev) => prev.filter((b) => !ids.has(b.id)));
    }, 760);
  };

  const triggerBounce = (key: string) => {
    setBouncingKey(key);
    scheduleTimeout(() => {
      setBouncingKey((curr) => (curr === key ? null : curr));
    }, 280);
  };

  const markFreshPost = (id: string) => {
    setFreshPostIds((prev) => ({ ...prev, [id]: true }));
    scheduleTimeout(() => {
      setFreshPostIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, 450);
  };

  const markFreshComment = (id: string) => {
    setFreshCommentIds((prev) => ({ ...prev, [id]: true }));
    scheduleTimeout(() => {
      setFreshCommentIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, 450);
  };

  const insertPostEmoji = (emoji: string, sourceKey: string) => {
    triggerBounce(sourceKey);
    spawnEmojiBursts('POST_COMPOSER', [emoji]);
    const el = postTextareaRef.current;
    if (el && typeof el.selectionStart === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd ?? start;
      setMessage((prev) => {
        const next = prev.slice(0, start) + emoji + prev.slice(end);
        return next.length <= 600 ? next : prev;
      });
      requestAnimationFrame(() => {
        el.focus();
        const cursor = Math.min(start + emoji.length, 600);
        el.setSelectionRange(cursor, cursor);
      });
    } else {
      setMessage((prev) => ((prev + emoji).length <= 600 ? prev + emoji : prev));
    }
  };

  const insertCommentEmoji = (postId: string, emoji: string, sourceKey: string) => {
    triggerBounce(sourceKey);
    spawnEmojiBursts(`COMMENT_${postId}`, [emoji]);
    setCommentDrafts((prev) => {
      const current = prev[postId] || '';
      if (current.length + emoji.length > 400) return prev;
      return { ...prev, [postId]: current + emoji };
    });
  };

  const fetchPosts = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/public/community/posts?visitorId=${encodeURIComponent(visitorId)}`,
        {
          headers: { 'X-Avalon-Visitor-Id': visitorId },
        }
      );
      if (!res.ok) return;
      const data = (await res.json()) as { posts?: CommunityPost[] };
      if (Array.isArray(data.posts)) {
        setPosts(data.posts);
      }
    } catch {
      // Silent retry via polling/WS
    } finally {
      setLoading(false);
    }
  }, [visitorId]);

  useEffect(() => {
    void fetchPosts();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchPosts();
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [fetchPosts]);

  usePublicLiveSocket((ev) => {
    if (ev.type.startsWith('community:')) {
      void fetchPosts();
    }
  });

  const handleSubmitPost = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = authorName.trim();
    const cleanMsg = message.trim();
    if (cleanName.length < 2) {
      setError(t('Weka jina lako kwanza (angalau herufi 2).', 'Please enter your name (min 2 characters).'));
      return;
    }
    if (cleanMsg.length < 2) {
      setError(t('Andika ujumbe au maoni yako kwanza.', 'Please write your message first.'));
      return;
    }
    setError(null);
    setPosting(true);
    try {
      savePublicAuthorName(cleanName);
      const res = await fetch('/api/public/community/posts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Avalon-Visitor-Id': visitorId,
        },
        body: JSON.stringify({
          authorName: cleanName,
          message: cleanMsg,
          visitorId,
        }),
      });
      const data = (await res.json()) as { post?: CommunityPost; error?: string };
      if (!res.ok || !data.post) {
        setError(data.error || t('Imeshindwa kutuma ujumbe.', 'Failed to publish post.'));
        return;
      }
      const sentEmojis = extractBurstEmojis(cleanMsg);
      setMessage('');
      setPostEmojiOpen(false);
      setMobileComposerOpen(false);
      markFreshPost(data.post.id);
      setPosts((prev) => [data.post!, ...prev]);
      if (sentEmojis.length > 0) {
        spawnEmojiBursts('POST_COMPOSER', sentEmojis);
      }
    } catch {
      setError(t('Mtandao unasuasua. Jaribu tena.', 'Network error. Please try again.'));
    } finally {
      setPosting(false);
    }
  };

  const handleReact = async (
    targetType: 'POST' | 'COMMENT',
    targetId: string,
    reaction: CommunityReactionType
  ) => {
    try {
      const res = await fetch('/api/public/community/react', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Avalon-Visitor-Id': visitorId,
        },
        body: JSON.stringify({
          targetType,
          targetId,
          reaction,
          visitorId,
        }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        targetType: 'POST' | 'COMMENT';
        targetId: string;
        likesCount: number;
        dislikesCount: number;
        viewerReaction: CommunityReactionType | null;
      };
      setPosts((prev) =>
        prev.map((post) => {
          if (data.targetType === 'POST' && post.id === data.targetId) {
            return {
              ...post,
              likesCount: data.likesCount,
              dislikesCount: data.dislikesCount,
              viewerReaction: data.viewerReaction,
            };
          }
          if (data.targetType === 'COMMENT') {
            return {
              ...post,
              comments: post.comments.map((c) =>
                c.id === data.targetId
                  ? {
                      ...c,
                      likesCount: data.likesCount,
                      dislikesCount: data.dislikesCount,
                      viewerReaction: data.viewerReaction,
                    }
                  : c
              ),
            };
          }
          return post;
        })
      );
    } catch {
      // Ignore transient failure
    }
  };

  const handleSubmitComment = async (postId: string, e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = authorName.trim();
    const cleanCmt = (commentDrafts[postId] || '').trim();
    if (cleanName.length < 2) {
      setError(t('Weka jina lako kwanza kabla ya kujibu.', 'Enter your name in the composer before replying.'));
      setMobileComposerOpen(true);
      return;
    }
    if (!cleanCmt) return;
    setError(null);
    setCommentSubmitting((prev) => ({ ...prev, [postId]: true }));
    try {
      savePublicAuthorName(cleanName);
      const res = await fetch(`/api/public/community/posts/${encodeURIComponent(postId)}/comments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Avalon-Visitor-Id': visitorId,
        },
        body: JSON.stringify({
          authorName: cleanName,
          message: cleanCmt,
          visitorId,
        }),
      });
      const data = (await res.json()) as {
        comment?: CommunityPost['comments'][number];
        error?: string;
      };
      if (!res.ok || !data.comment) {
        setError(data.error || t('Imeshindwa kutuma maoni.', 'Failed to post comment.'));
        return;
      }
      const sentEmojis = extractBurstEmojis(cleanCmt);
      setCommentDrafts((prev) => ({ ...prev, [postId]: '' }));
      setOpenCommentEmojiPostId((prev) => (prev === postId ? null : prev));
      setExpandedPostIds((prev) => ({ ...prev, [postId]: true }));
      markFreshComment(data.comment.id);
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId ? { ...p, comments: [...p.comments, data.comment!] } : p
        )
      );
      if (sentEmojis.length > 0) {
        spawnEmojiBursts(`COMMENT_${postId}`, sentEmojis);
      }
    } catch {
      setError(t('Mtandao unasuasua. Jaribu tena.', 'Network error. Please try again.'));
    } finally {
      setCommentSubmitting((prev) => ({ ...prev, [postId]: false }));
    }
  };

  const handleDeletePost = async (postId: string) => {
    if (!staffAuthFetch) return;
    const res = await staffAuthFetch(`/api/community/posts/${encodeURIComponent(postId)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setPosts((prev) => prev.filter((p) => p.id !== postId));
    }
  };

  const handleDeleteComment = async (postId: string, commentId: string) => {
    if (!staffAuthFetch) return;
    const res = await staffAuthFetch(`/api/community/comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? { ...p, comments: p.comments.filter((c) => c.id !== commentId) }
            : p
        )
      );
    }
  };

  const handleTogglePin = async (post: CommunityPost) => {
    if (!staffAuthFetch) return;
    const res = await staffAuthFetch(`/api/community/posts/${encodeURIComponent(post.id)}/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pinned: !post.pinned }),
    });
    if (res.ok) {
      void fetchPosts();
    }
  };

  const handleBulkDeletePosts = async () => {
    if (!canModerate || !staffAuthFetch || selectedVisiblePostIds.length === 0) return;
    setDeletingBulkPosts(true);
    try {
      const res = await staffAuthFetch('/api/community/posts/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedVisiblePostIds }),
      });
      if (res.ok) {
        const deletedSet = new Set(selectedVisiblePostIds);
        setPosts((prev) => prev.filter((p) => !deletedSet.has(p.id)));
        setSelectedPostIds((prev) => prev.filter((id) => !deletedSet.has(id)));
        setConfirmBulkDeletePosts(false);
      }
    } finally {
      setDeletingBulkPosts(false);
    }
  };

  const totalCommentsCount = useMemo(
    () => posts.reduce((acc, p) => acc + p.comments.length, 0),
    [posts]
  );

  const pinnedCount = useMemo(
    () => posts.filter((p) => p.pinned).length,
    [posts]
  );

  const filteredPosts = useMemo(() => {
    const q = feedSearch.trim().toLowerCase();
    let list = posts.filter((p) => {
      if (feedFilter === 'PINNED' && !p.pinned) return false;
      if (!q) return true;
      const inPost =
        p.authorName.toLowerCase().includes(q) ||
        p.message.toLowerCase().includes(q);
      const inComments = p.comments.some(
        (c) =>
          c.authorName.toLowerCase().includes(q) ||
          c.message.toLowerCase().includes(q)
      );
      return inPost || inComments;
    });

    if (feedFilter === 'POPULAR') {
      list = [...list].sort((a, b) => {
        const scoreB = b.likesCount * 2 + b.comments.length * 3;
        const scoreA = a.likesCount * 2 + a.comments.length * 3;
        return scoreB - scoreA;
      });
    }
    return list;
  }, [posts, feedFilter, feedSearch]);

  const DEFAULT_VISIBLE = 5;
  const visiblePosts = showAllPosts
    ? filteredPosts
    : filteredPosts.slice(0, DEFAULT_VISIBLE);
  const hiddenCount = Math.max(0, filteredPosts.length - visiblePosts.length);

  const visiblePostIdSet = useMemo(() => new Set(visiblePosts.map((p) => p.id)), [visiblePosts]);
  const selectedVisiblePostIds = useMemo(
    () => selectedPostIds.filter((id) => visiblePostIdSet.has(id)),
    [selectedPostIds, visiblePostIdSet]
  );
  const allVisiblePostsMarked =
    visiblePosts.length > 0 && selectedVisiblePostIds.length === visiblePosts.length;

  const fullWallContent = (
    <section
      id={embedded ? 'jamii' : undefined}
      className={`bg-white flex flex-col overflow-hidden ${
        embedded
          ? 'rounded-2xl border border-slate-200 shadow-xs'
          : 'rounded-2xl border border-slate-200 shadow-2xl max-h-[88vh] w-full max-w-5xl'
      }`}
    >
      {/* Unified Executive Header */}
      <div className="bg-[#071942] text-white px-5 py-4 sm:px-6 flex items-center justify-between gap-3 border-b border-amber-400/20 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-amber-400 text-[#071942] flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-extrabold text-white leading-tight truncate">
              {t('Ukumbi wa Wateja & Maoni', 'Customer Community Wall')}
            </h2>
            <div className="text-xs text-blue-200 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
              <span>{posts.length} {t('mijadala', 'posts')}</span>
              <span aria-hidden="true">&middot;</span>
              <span>{totalCommentsCount} {t('maoni', 'replies')}</span>
              <span aria-hidden="true">&middot;</span>
              <span className="text-amber-300 font-semibold">
                {t('Wazi kwa kila mteja', 'Open live chat')}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setMobileComposerOpen((prev) => !prev);
              window.setTimeout(() => postTextareaRef.current?.focus(), 60);
            }}
            className="lg:hidden min-h-[40px] px-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            {mobileComposerOpen ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            <span>
              {mobileComposerOpen
                ? t('Funga', 'Close')
                : t('Andika', 'Write')}
            </span>
          </button>

          {!embedded && (
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              aria-label={t('Funga ukumbi', 'Close community wall')}
              className="min-h-[40px] min-w-[40px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Main Split Workspace: Composer Rail (left on desktop) + Organized Feed (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 flex-1 min-h-0 overflow-y-auto lg:overflow-hidden">
        {/* Composer Column */}
        <aside
          className={`${
            mobileComposerOpen || posts.length === 0 ? 'block' : 'hidden lg:block'
          } lg:col-span-4 bg-slate-50/80 border-b lg:border-b-0 lg:border-r border-slate-200 p-4 sm:p-5`}
        >
          <form onSubmit={handleSubmitPost} className="relative space-y-3.5">
            {/* Floating Emoji Burst Overlay */}
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-0 overflow-visible z-20"
              aria-hidden="true"
            >
              {emojiBursts
                .filter((b) => b.target === 'POST_COMPOSER')
                .map((burst) => (
                  <span
                    key={burst.id}
                    style={{ left: `${burst.offsetPct}%` }}
                    className="emoji-float-burst absolute top-2 text-2xl select-none"
                  >
                    {burst.emoji}
                  </span>
                ))}
            </div>

            <div>
              <h3 className="font-display text-sm font-extrabold text-[#071942]">
                {t('Tuma Ujumbe au Swali', 'Start a Discussion')}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {t(
                  'Shiriki maoni yako kuhusu huduma, bidhaa, Wi-Fi au Spin.',
                  'Ask a question or share feedback about AVALON services.'
                )}
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('Jina Lako', 'Your Name')}
              </label>
              <input
                type="text"
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                maxLength={40}
                placeholder={t('Mfano: Asha Juma', 'e.g. Asha Juma')}
                className="w-full h-10 px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#071942]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-700">
                  {t('Ujumbe Wako', 'Your Message')}
                </label>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {message.length}/600
                </span>
              </div>
              <textarea
                ref={postTextareaRef}
                rows={4}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                maxLength={600}
                placeholder={t(
                  'Andika hapa ujumbe, pongezi au swali lako...',
                  'Write your message, review, or question here...'
                )}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 resize-none focus:outline-none focus:ring-2 focus:ring-[#071942]"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPostEmojiOpen((prev) => !prev)}
                aria-label={t('Chagua emoji', 'Choose emoji')}
                aria-expanded={postEmojiOpen}
                className={`min-h-[42px] px-3 rounded-xl border inline-flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer transition-colors shrink-0 ${
                  postEmojiOpen
                    ? 'bg-amber-50 border-amber-400 text-[#071942]'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Smile className="w-4 h-4" />
                <span>{t('Emoji', 'Emoji')}</span>
              </button>

              <button
                type="submit"
                disabled={posting}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#071942] hover:bg-[#0f2966] disabled:opacity-60 text-amber-400 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Send className="w-4 h-4" />
                <span>{posting ? t('Inatuma...', 'Posting...') : t('Chapisha Ujumbe', 'Publish Post')}</span>
              </button>
            </div>

            {postEmojiOpen && (
              <div className="emoji-picker-pop rounded-xl border border-slate-200 bg-white p-2.5 space-y-2 shadow-sm">
                <div className="flex items-center gap-1 border-b border-slate-100 pb-1.5">
                  {EMOJI_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setEmojiCategory(cat.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                        emojiCategory === cat.id
                          ? 'bg-[#071942] text-amber-300'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {isSw ? cat.swLabel : cat.enLabel}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-8 gap-1">
                  {(EMOJI_CATEGORIES.find((c) => c.id === emojiCategory) || EMOJI_CATEGORIES[0]).emojis.map(
                    (em) => {
                      const key = `picker-${emojiCategory}-${em}`;
                      return (
                        <button
                          key={em}
                          type="button"
                          onClick={() => insertPostEmoji(em, key)}
                          aria-label={`Weka ${em}`}
                          className={`min-h-[34px] rounded-lg hover:bg-slate-100 active:scale-95 text-lg flex items-center justify-center cursor-pointer transition-all ${
                            bouncingKey === key ? 'emoji-tap-bounce' : ''
                          }`}
                        >
                          {em}
                        </button>
                      );
                    }
                  )}
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2"
              >
                {error}
              </div>
            )}
          </form>
        </aside>

        {/* Organized Feed Column */}
        <div className="lg:col-span-8 flex flex-col min-w-0">
          {/* Feed Filter & Search Toolbar */}
          <div className="px-4 sm:px-5 py-3 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 shrink-0">
              <button
                type="button"
                onClick={() => setFeedFilter('ALL')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                  feedFilter === 'ALL'
                    ? 'bg-white text-[#071942] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('Mpya Zote', 'Latest')}
              </button>
              {pinnedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFeedFilter('PINNED')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                    feedFilter === 'PINNED'
                      ? 'bg-white text-[#071942] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t('Zilizobandikwa', 'Pinned')} ({pinnedCount})
                </button>
              )}
              <button
                type="button"
                onClick={() => setFeedFilter('POPULAR')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                  feedFilter === 'POPULAR'
                    ? 'bg-white text-[#071942] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('Maarufu', 'Popular')}
              </button>
            </div>

            <div className="relative flex-1 min-w-[160px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={feedSearch}
                onChange={(e) => setFeedSearch(e.target.value)}
                placeholder={t('Tafuta kwenye maoni...', 'Filter messages...')}
                className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#071942]"
              />
            </div>
          </div>

          {/* Discussions List */}
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">
              {t('Inapakia ukumbi wa wateja...', 'Loading community wall...')}
            </div>
          ) : filteredPosts.length === 0 ? (
            <div className="p-8 sm:p-10 text-center space-y-2">
              <MessageSquare className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-700">
                {feedSearch.trim()
                  ? t('Hakuna ujumbe unaolingana na utafutaji wako.', 'No messages match your search.')
                  : t('Kuwa wa kwanza kuanzisha mazungumzo hapa!', 'Be the first to start a conversation here!')}
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {t(
                  'Maoni yako, maswali na uzoefu wako vinawasaidia wateja wengine wa AVALON.',
                  'Your reviews, questions, and feedback help everyone in the AVALON community.'
                )}
              </p>
            </div>
          ) : (
            <>
              {canModerate && staffAuthFetch && visiblePosts.length > 0 && (
                <div className="px-4 sm:px-5 py-2 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label className="inline-flex items-center gap-2 font-bold text-[#071942] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={allVisiblePostsMarked}
                      onChange={() => {
                        setConfirmBulkDeletePosts(false);
                        setSelectedPostIds(
                          allVisiblePostsMarked ? [] : visiblePosts.map((p) => p.id)
                        );
                      }}
                      className="w-4 h-4 accent-[#071942] rounded cursor-pointer"
                    />
                    <span>
                      {allVisiblePostsMarked
                        ? t(`Ondoa Alama Zote (${visiblePosts.length})`, `Unmark All (${visiblePosts.length})`)
                        : t(`Mark Jumbe Zote (${visiblePosts.length})`, `Mark All (${visiblePosts.length})`)}
                    </span>
                  </label>

                  {selectedVisiblePostIds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      {confirmBulkDeletePosts ? (
                        <>
                          <button
                            type="button"
                            disabled={deletingBulkPosts}
                            onClick={() => void handleBulkDeletePosts()}
                            className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            {deletingBulkPosts
                              ? t('Inafuta...', 'Deleting...')
                              : t(`Thibitisha Futa (${selectedVisiblePostIds.length})`, `Confirm (${selectedVisiblePostIds.length})`)}
                          </button>
                          <button
                            type="button"
                            disabled={deletingBulkPosts}
                            onClick={() => setConfirmBulkDeletePosts(false)}
                            className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold cursor-pointer"
                          >
                            {t('Ghairi', 'Cancel')}
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setSelectedPostIds([])}
                            className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold cursor-pointer"
                          >
                            {t('Ondoa Alama', 'Clear')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmBulkDeletePosts(true)}
                            className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>
                              {t(`Futa Zilizochaguliwa (${selectedVisiblePostIds.length})`, `Delete Selected (${selectedVisiblePostIds.length})`)}
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
                {visiblePosts.map((post) => {
                  const isExpanded =
                    Boolean(expandedPostIds[post.id]) || post.comments.length <= 2;
                  const isReplyOpen = Boolean(replyOpenPostIds[post.id]);
                  const visibleComments = isExpanded
                    ? post.comments
                    : post.comments.slice(-2);
                  const isPostMarked =
                    canModerate && staffAuthFetch && selectedVisiblePostIds.includes(post.id);

                  return (
                    <article
                      key={post.id}
                      className={`px-4 sm:px-5 py-4 space-y-2.5 transition-colors ${
                        isPostMarked
                          ? 'bg-amber-50/70'
                          : freshPostIds[post.id]
                          ? 'community-item-pop bg-amber-50/30'
                          : 'hover:bg-slate-50/40'
                      }`}
                    >
                      {/* Post Header */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {canModerate && staffAuthFetch && (
                            <input
                              type="checkbox"
                              aria-label={`Mark post ${post.authorName}`}
                              checked={Boolean(isPostMarked)}
                              onChange={() =>
                                setSelectedPostIds((prev) =>
                                  prev.includes(post.id)
                                    ? prev.filter((id) => id !== post.id)
                                    : [...prev, post.id]
                                )
                              }
                              className="w-4 h-4 accent-[#071942] rounded cursor-pointer shrink-0"
                            />
                          )}
                          <div className="w-9 h-9 rounded-full bg-[#071942] text-amber-300 font-display font-bold text-xs flex items-center justify-center shrink-0">
                            {getInitials(post.authorName)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap text-xs">
                              <span className="font-display font-bold text-sm text-[#071942] truncate">
                                {post.authorName}
                              </span>
                              <span className="text-slate-300" aria-hidden="true">
                                &middot;
                              </span>
                              <span className="text-slate-500">
                                {formatRelativeTime(post.createdAt, isSw)}
                              </span>
                              {post.pinned && (
                                <>
                                  <span className="text-slate-300" aria-hidden="true">
                                    &middot;
                                  </span>
                                  <span className="inline-flex items-center gap-1 font-bold text-amber-700">
                                    <Pin className="w-3 h-3" />
                                    <span>{t('Imebandikwa', 'Pinned')}</span>
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {canModerate && staffAuthFetch && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleTogglePin(post)}
                              title={post.pinned ? 'Ondoa pini' : 'Bandika juu'}
                              className={`p-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                                post.pinned
                                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                                  : 'border-slate-200 text-slate-500 hover:bg-slate-50'
                              }`}
                            >
                              <Pin className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeletePost(post.id)}
                              title="Futa ujumbe"
                              className="p-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs cursor-pointer transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Post Body */}
                      <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap break-words pl-12">
                        {post.message}
                      </p>

                      {/* Clean Action Bar */}
                      <div className="pl-12 flex flex-wrap items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => void handleReact('POST', post.id, 'LIKE')}
                          className={`min-h-[32px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors tabular-nums ${
                            post.viewerReaction === 'LIKE'
                              ? 'bg-blue-50 text-[#071942]'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <ThumbsUp className="w-3.5 h-3.5" />
                          <span>{post.likesCount}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleReact('POST', post.id, 'DISLIKE')}
                          className={`min-h-[32px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors tabular-nums ${
                            post.viewerReaction === 'DISLIKE'
                              ? 'bg-red-50 text-red-700'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <ThumbsDown className="w-3.5 h-3.5" />
                          <span>{post.dislikesCount}</span>
                        </button>

                        {post.comments.length > 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedPostIds((prev) => ({ ...prev, [post.id]: !isExpanded }))
                            }
                            className="min-h-[32px] px-2.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer tabular-nums"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>
                              {isExpanded
                                ? t('Ficha maoni', 'Hide')
                                : t(`Maoni ${post.comments.length}`, `${post.comments.length} replies`)}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            setReplyOpenPostIds((prev) => ({
                              ...prev,
                              [post.id]: !prev[post.id],
                            }))
                          }
                          className={`min-h-[32px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                            isReplyOpen
                              ? 'bg-[#071942] text-amber-300'
                              : 'text-[#071942] hover:bg-slate-100'
                          }`}
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>{t('Jibu', 'Reply')}</span>
                          {post.comments.length > 0 && post.comments.length <= 2 && (
                            <span className="font-mono tabular-nums text-[11px] opacity-75">
                              ({post.comments.length})
                            </span>
                          )}
                        </button>
                      </div>

                      {/* Clean Thread List & On-Demand Reply Box (No nested boxes!) */}
                      {(post.comments.length > 0 || isReplyOpen) && (
                        <div className="ml-6 sm:ml-12 bg-slate-50/90 rounded-xl px-3.5 py-2.5 space-y-2.5">
                          {post.comments.length > 2 && !isExpanded && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedPostIds((prev) => ({ ...prev, [post.id]: true }))
                              }
                              className="text-xs font-bold text-[#071942] hover:underline cursor-pointer"
                            >
                              {t(
                                `Onyesha maoni yote ${post.comments.length}...`,
                                `View all ${post.comments.length} replies...`
                              )}
                            </button>
                          )}

                          {visibleComments.length > 0 && (
                            <div className="divide-y divide-slate-200/70">
                              {visibleComments.map((cmt) => (
                                <div
                                  key={cmt.id}
                                  className={`py-2 first:pt-0 last:pb-0 space-y-1 ${
                                    freshCommentIds[cmt.id] ? 'community-item-pop' : ''
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="text-xs">
                                      <span className="font-bold text-[#071942]">
                                        {cmt.authorName}
                                      </span>
                                      <span className="text-slate-400 mx-1.5">&middot;</span>
                                      <span className="text-slate-500">
                                        {formatRelativeTime(cmt.createdAt, isSw)}
                                      </span>
                                    </div>
                                    {canModerate && staffAuthFetch && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleDeleteComment(post.id, cmt.id)
                                        }
                                        title="Futa maoni"
                                        className="text-red-500 hover:text-red-700 p-0.5 cursor-pointer"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                  <p className="text-xs sm:text-sm text-slate-700 whitespace-pre-wrap break-words">
                                    {cmt.message}
                                  </p>
                                  <div className="flex items-center gap-2 pt-0.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleReact('COMMENT', cmt.id, 'LIKE')
                                      }
                                      className={`px-1.5 py-0.5 rounded text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer tabular-nums ${
                                        cmt.viewerReaction === 'LIKE'
                                          ? 'text-blue-700 bg-blue-100/70'
                                          : 'text-slate-500 hover:text-slate-800'
                                      }`}
                                    >
                                      <ThumbsUp className="w-3 h-3" />
                                      <span>{cmt.likesCount}</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleReact('COMMENT', cmt.id, 'DISLIKE')
                                      }
                                      className={`px-1.5 py-0.5 rounded text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer tabular-nums ${
                                        cmt.viewerReaction === 'DISLIKE'
                                          ? 'text-red-700 bg-red-100/70'
                                          : 'text-slate-500 hover:text-slate-800'
                                      }`}
                                    >
                                      <ThumbsDown className="w-3 h-3" />
                                      <span>{cmt.dislikesCount}</span>
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {isReplyOpen && (
                            <div className="relative space-y-1.5 pt-1 border-t border-slate-200/70">
                              <div
                                className="pointer-events-none absolute inset-x-0 top-0 h-0 overflow-visible z-20"
                                aria-hidden="true"
                              >
                                {emojiBursts
                                  .filter((b) => b.target === `COMMENT_${post.id}`)
                                  .map((burst) => (
                                    <span
                                      key={burst.id}
                                      style={{ left: `${burst.offsetPct}%` }}
                                      className="emoji-float-burst absolute top-0 text-xl select-none"
                                    >
                                      {burst.emoji}
                                    </span>
                                  ))}
                              </div>

                              <form
                                onSubmit={(e) => void handleSubmitComment(post.id, e)}
                                className="flex items-center gap-2 pt-1.5"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenCommentEmojiPostId((prev) =>
                                      prev === post.id ? null : post.id
                                    )
                                  }
                                  aria-label={t('Chagua emoji kwa maoni', 'Add emoji')}
                                  className={`min-h-[36px] min-w-[36px] rounded-lg border flex items-center justify-center cursor-pointer shrink-0 transition-colors ${
                                    openCommentEmojiPostId === post.id
                                      ? 'bg-amber-100 border-amber-400 text-[#071942]'
                                      : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  <Smile className="w-4 h-4" />
                                </button>
                                <input
                                  type="text"
                                  value={commentDrafts[post.id] || ''}
                                  onChange={(e) =>
                                    setCommentDrafts((prev) => ({
                                      ...prev,
                                      [post.id]: e.target.value,
                                    }))
                                  }
                                  maxLength={400}
                                  placeholder={t('Andika jibu lako...', 'Write your reply...')}
                                  className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#071942]"
                                />
                                <button
                                  type="submit"
                                  disabled={Boolean(commentSubmitting[post.id])}
                                  className="min-h-[36px] px-3.5 rounded-lg bg-[#071942] hover:bg-[#0f2966] disabled:opacity-50 text-amber-400 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  <span>{t('Tuma', 'Send')}</span>
                                </button>
                              </form>

                              {openCommentEmojiPostId === post.id && (
                                <div className="emoji-picker-pop grid grid-cols-8 gap-1 p-2 rounded-xl bg-white border border-slate-200 shadow-sm">
                                  {REPLY_EMOJIS.map((em) => {
                                    const key = `reply-${post.id}-${em}`;
                                    return (
                                      <button
                                        key={em}
                                        type="button"
                                        onClick={() => insertCommentEmoji(post.id, em, key)}
                                        aria-label={`Weka ${em}`}
                                        className={`min-h-[34px] rounded-lg hover:bg-slate-100 active:scale-95 text-lg flex items-center justify-center cursor-pointer transition-transform ${
                                          bouncingKey === key ? 'emoji-tap-bounce' : ''
                                        }`}
                                      >
                                        {em}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>

              {(hiddenCount > 0 || showAllPosts) && filteredPosts.length > DEFAULT_VISIBLE && (
                <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 text-center">
                  <button
                    type="button"
                    onClick={() => setShowAllPosts((prev) => !prev)}
                    className="text-xs font-bold text-[#071942] hover:underline inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>
                      {showAllPosts
                        ? t('Punguza Orodha', 'Show Fewer')
                        : t(
                            `Onyesha Mijadala Mingine ${hiddenCount}`,
                            `Show ${hiddenCount} More Discussions`
                          )}
                    </span>
                    {showAllPosts ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );

  if (embedded) {
    return fullWallContent;
  }

  return (
    <>
      {/* Clean Single Community Box ("Sanduku Tu" — Zero message clutter on main page) */}
      <section
        id="jamii"
        className="rounded-2xl bg-white p-5 sm:p-6 border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="flex items-start sm:items-center gap-4 min-w-0">
          <div className="w-12 h-12 rounded-2xl bg-[#071942] text-amber-400 flex items-center justify-center shrink-0">
            <Users className="w-6 h-6" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
              <span className="font-bold text-amber-700">
                {t('Ukumbi wa Wateja', 'Customer Community')}
              </span>
              <span aria-hidden="true">&middot;</span>
              <span>
                {posts.length} {t('mijadala', 'posts')}
              </span>
              <span aria-hidden="true">&middot;</span>
              <span>
                {totalCommentsCount} {t('maoni', 'replies')}
              </span>
            </div>
            <h3 className="font-display text-lg sm:text-xl font-extrabold text-[#071942] leading-snug">
              {t('Mazungumzo & Maoni ya Wateja (Live Chat)', 'Customer Chat & Feedback Box')}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {t(
                'Bonyeza hapa kufungua sanduku la mazungumzo — soma maoni, uliza swali au toa mrejesho moja kwa moja.',
                'Tap to open the live community wall — read feedback, ask questions, or leave a review.'
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setMobileComposerOpen(false);
              setModalOpen(true);
            }}
            className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl bg-[#071942] hover:bg-[#0e2861] text-amber-300 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap shadow-sm"
          >
            <MessageSquare className="w-4 h-4 shrink-0" />
            <span>{t('Fungua Ukumbi wa Chat', 'Open Community Chat')}</span>
          </button>
        </div>
      </section>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={t('Ukumbi wa Wateja', 'Customer Community Wall')}
        >
          <div
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs"
            onClick={() => setModalOpen(false)}
          />
          <div className="relative z-10 w-full flex justify-center">
            {fullWallContent}
          </div>
        </div>
      )}
    </>
  );
};
