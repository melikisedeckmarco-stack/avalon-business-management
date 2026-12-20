import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Pin,
  Send,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Users,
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
}

function formatRelativeTime(iso: string, isSw: boolean): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return isSw ? 'Sasa hivi' : 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return isSw ? `Dakika ${diffMin} zilizopita` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return isSw ? `Saa ${diffHr} zilizopita` : `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return isSw ? `Siku ${diffDay} zilizopita` : `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString();
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AV';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export const PublicCommunityFeed: React.FC<PublicCommunityFeedProps> = ({
  staffAuthFetch,
  canModerate = false,
  defaultAuthorName = '',
}) => {
  const { lang, t } = useLanguage();
  const isSw = lang === 'sw';
  const visitorId = useMemo(() => getOrCreatePublicVisitorId(), []);

  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [authorName, setAuthorName] = useState<string>(
    () => defaultAuthorName || loadSavedPublicAuthorName()
  );
  const [message, setMessage] = useState('');
  const [posting, setPosting] = useState(false);

  const [expandedPostIds, setExpandedPostIds] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [commentSubmitting, setCommentSubmitting] = useState<Record<string, boolean>>({});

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
      void fetchPosts();
    }, 15_000);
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
      setMessage('');
      setPosts((prev) => [data.post!, ...prev]);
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
      setError(t('Weka jina lako juu kabla ya kuandika maoni.', 'Enter your name above before commenting.'));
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
      setCommentDrafts((prev) => ({ ...prev, [postId]: '' }));
      setExpandedPostIds((prev) => ({ ...prev, [postId]: true }));
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId ? { ...p, comments: [...p.comments, data.comment!] } : p
        )
      );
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

  return (
    <section id="jamii" className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-700">
            <Users className="w-4 h-4" />
            <span>{t('UKUMBI WA WATEJA (LIVE CHAT)', 'CUSTOMER COMMUNITY WALL')}</span>
          </div>
          <h2 className="font-display text-2xl font-extrabold text-[#071942] mt-1">
            {t('Mazungumzo & Maoni ya Wateja', 'Customer Chatting & Feedback')}
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            {t(
              'Andika ujumbe, uliza swali, toa maoni na ubonyeze Like au Dislike moja kwa moja kabla hata ya kuingia.',
              'Share feedback, ask questions, comment, and react with Like or Dislike right from the public wall.'
            )}
          </p>
        </div>
        <div className="text-xs font-semibold text-slate-500 tabular-nums">
          {posts.length} {t('mijadala hewani', 'live posts')}
        </div>
      </div>

      {/* Composer Box */}
      <form
        onSubmit={handleSubmitPost}
        className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3"
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-1">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {t('Jina Lako', 'Your Name')}
            </label>
            <input
              type="text"
              value={authorName}
              onChange={(e) => setAuthorName(e.target.value)}
              maxLength={40}
              placeholder={t('Mfano: Asha Juma', 'e.g. Asha Juma')}
              className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#071942]"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {t('Ujumbe / Maoni Yako', 'What is on your mind?')}
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <textarea
                rows={2}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                maxLength={600}
                placeholder={t(
                  'Andika hapa kuhusu huduma za AVALON, Wi-Fi, miamala au Spin...',
                  'Share thoughts about AVALON services, Wi-Fi, agency banking, or Spin lottery...'
                )}
                className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white text-sm text-slate-900 resize-none focus:outline-none focus:ring-2 focus:ring-[#071942]"
              />
              <button
                type="submit"
                disabled={posting}
                className="min-h-[44px] sm:self-end px-5 rounded-xl bg-[#071942] hover:bg-[#0f2966] disabled:opacity-60 text-amber-400 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer shrink-0 transition-colors"
              >
                <Send className="w-4 h-4" />
                <span>{posting ? t('Inatuma...', 'Posting...') : t('Chapisha', 'Post')}</span>
              </button>
            </div>
          </div>
        </div>
        {error && (
          <div
            role="alert"
            className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
          >
            {error}
          </div>
        )}
      </form>

      {/* Feed List */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          {t('Inapakia ukumbi wa wateja...', 'Loading community wall...')}
        </div>
      ) : posts.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
          <MessageSquare className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-semibold text-slate-700">
            {t('Kuwa wa kwanza kuanzisha mazungumzo hapa!', 'Be the first to start a conversation here!')}
          </p>
          <p className="text-xs text-slate-500">
            {t(
              'Maoni yako, maswali na uzoefu wako vinawasaidia wateja wengine wa AVALON.',
              'Your reviews, questions, and feedback help everyone in the AVALON community.'
            )}
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {posts.map((post) => {
            const isExpanded = Boolean(expandedPostIds[post.id]) || post.comments.length <= 2;
            const visibleComments = isExpanded ? post.comments : post.comments.slice(-2);

            return (
              <article
                key={post.id}
                className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3"
              >
                {/* Post Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-full bg-[#071942] text-amber-300 font-display font-bold text-xs flex items-center justify-center shrink-0">
                      {getInitials(post.authorName)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-display font-bold text-sm text-[#071942] truncate">
                          {post.authorName}
                        </span>
                        {post.pinned && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700">
                            <Pin className="w-3 h-3" />
                            <span>{t('Imebandikwa', 'Pinned')}</span>
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {formatRelativeTime(post.createdAt, isSw)}
                      </div>
                    </div>
                  </div>

                  {canModerate && staffAuthFetch && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleTogglePin(post)}
                        title={post.pinned ? 'Ondoa pini' : 'Bandika juu'}
                        className={`p-2 rounded-lg border text-xs cursor-pointer transition-colors ${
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
                        className="p-2 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Post Body */}
                <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap break-words">
                  {post.message}
                </p>

                {/* Reaction + Comment Action Row */}
                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleReact('POST', post.id, 'LIKE')}
                      className={`min-h-[36px] px-3 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors tabular-nums ${
                        post.viewerReaction === 'LIKE'
                          ? 'bg-blue-50 border-blue-400 text-[#071942]'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>{t('Penda', 'Like')}</span>
                      <span>{post.likesCount}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleReact('POST', post.id, 'DISLIKE')}
                      className={`min-h-[36px] px-3 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors tabular-nums ${
                        post.viewerReaction === 'DISLIKE'
                          ? 'bg-red-50 border-red-400 text-red-700'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <ThumbsDown className="w-3.5 h-3.5" />
                      <span>{t('Sipendi', 'Dislike')}</span>
                      <span>{post.dislikesCount}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setExpandedPostIds((prev) => ({ ...prev, [post.id]: !isExpanded }))
                    }
                    className="min-h-[36px] px-3 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer tabular-nums"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>
                      {post.comments.length} {t('Maoni', 'Comments')}
                    </span>
                    {post.comments.length > 2 &&
                      (isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ))}
                  </button>
                </div>

                {/* Comments Thread */}
                <div className="bg-slate-50/90 rounded-xl p-3 space-y-2.5 border border-slate-100">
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
                        `View all ${post.comments.length} comments...`
                      )}
                    </button>
                  )}

                  {visibleComments.map((cmt) => (
                    <div
                      key={cmt.id}
                      className="bg-white rounded-xl border border-slate-200/80 px-3 py-2.5 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs">
                          <span className="font-bold text-[#071942]">{cmt.authorName}</span>
                          <span className="text-slate-400 mx-1.5">&middot;</span>
                          <span className="text-slate-500">
                            {formatRelativeTime(cmt.createdAt, isSw)}
                          </span>
                        </div>
                        {canModerate && staffAuthFetch && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteComment(post.id, cmt.id)}
                            title="Futa maoni"
                            className="text-red-500 hover:text-red-700 p-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-wrap break-words">
                        {cmt.message}
                      </p>
                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => void handleReact('COMMENT', cmt.id, 'LIKE')}
                          className={`px-2 py-0.5 rounded text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer tabular-nums ${
                            cmt.viewerReaction === 'LIKE'
                              ? 'text-blue-700 bg-blue-50'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          <ThumbsUp className="w-3 h-3" />
                          <span>{cmt.likesCount}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleReact('COMMENT', cmt.id, 'DISLIKE')}
                          className={`px-2 py-0.5 rounded text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer tabular-nums ${
                            cmt.viewerReaction === 'DISLIKE'
                              ? 'text-red-700 bg-red-50'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          <ThumbsDown className="w-3 h-3" />
                          <span>{cmt.dislikesCount}</span>
                        </button>
                      </div>
                    </div>
                  ))}

                  {/* Inline Comment Box */}
                  <form
                    onSubmit={(e) => void handleSubmitComment(post.id, e)}
                    className="flex items-center gap-2 pt-1"
                  >
                    <input
                      type="text"
                      value={commentDrafts[post.id] || ''}
                      onChange={(e) =>
                        setCommentDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))
                      }
                      maxLength={400}
                      placeholder={t('Andika maoni yako...', 'Write a comment...')}
                      className="flex-1 h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#071942]"
                    />
                    <button
                      type="submit"
                      disabled={Boolean(commentSubmitting[post.id])}
                      className="h-9 px-3.5 rounded-lg bg-[#071942] hover:bg-[#0f2966] disabled:opacity-50 text-amber-400 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{t('Jibu', 'Reply')}</span>
                    </button>
                  </form>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
