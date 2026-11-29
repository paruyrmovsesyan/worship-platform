import React, { useRef, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useIsAppMode, useIsNativeApp } from '../hooks/useIsPWA';
import { usePageReady } from '../hooks/usePageReady';
import { FriendsSkeleton } from '../components/NativeSkeletons';
import { triggerHaptic } from '../utils/nativeFeatures';
import './Friends.css';

export default function Friends() {
  const { user, loading: authLoading } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const isPWA = useIsAppMode();
  const isNativeApp = useIsNativeApp();

  const [loading, setLoading] = useState(true);
  const [friends, setFriends] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [activeTab, setActiveTab] = useState('friends'); // default to 'friends'
  const searchInputRef = useRef(null);

  usePageReady(loading || authLoading);

  const fetchFriends = async () => {
    try {
      const res = await fetch('/friends_api.php?action=list');
      const data = await res.json();
      if (data.ok) {
        setFriends(data.friends || []);
      }
    } catch (e) {
      console.error(e);
    }
    setLoading(false);
  };

  useEffect(() => {
    if (!user && !authLoading) {
      navigate('/login?next=/friends');
      return undefined;
    }
    if (!user) return undefined;
    fetchFriends();
    const handleNativeRefresh = (event) => {
      const path = event?.detail?.pathname;
      if (!path || path === '/friends') {
        fetchFriends();
      }
    };
    window.addEventListener('wp-native-refresh', handleNativeRefresh);
    return () => window.removeEventListener('wp-native-refresh', handleNativeRefresh);
  }, [user, authLoading, navigate]);

  useEffect(() => {
    if (searchQuery.trim().length < 2) {
      setSearchResults([]);
      setSearchingUsers(false);
      return;
    }
    setSearchingUsers(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/friends_api.php?action=search_users&q=${encodeURIComponent(searchQuery.trim())}`);
        const data = await res.json();
        if (data.ok) {
          setSearchResults(data.users || []);
        }
      } catch (e) {
        console.error(e);
      } finally {
        setSearchingUsers(false);
      }
    }, 320);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const addFriend = async (userId) => {
    try {
      await fetch('/friends_api.php?action=add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: userId })
      });
      fetchFriends();
      if (searchQuery.length >= 2) {
        setSearchQuery(searchQuery + ' ');
        setTimeout(() => setSearchQuery(searchQuery.trim()), 100);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const acceptFriend = async (userId) => {
    try {
      const res = await fetch('/friends_api.php?action=accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: userId })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || t('friends.acceptError', 'Չհաջողվեց ընդունել հարցումը'));
      }
      await fetchFriends();
      window.dispatchEvent(new CustomEvent('wp-friendship-updated'));
    } catch (e) {
      console.error(e);
      window.alert(e.message || t('friends.acceptError', 'Չհաջողվեց ընդունել հարցումը'));
    }
  };

  const removeFriend = async (userId, isCancel = false) => {
    if (!isCancel && !window.confirm(t('friends.confirmRemove', 'Վստա՞հ եք, որ ցանկանում եք ջնջել այս ընկերոջը:'))) return;
    try {
      await fetch('/friends_api.php?action=remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: userId })
      });
      fetchFriends();
      if (searchQuery.length >= 2) {
        setSearchQuery(searchQuery + ' ');
        setTimeout(() => setSearchQuery(searchQuery.trim()), 100);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const openChat = async (userId) => {
    try {
      const res = await fetch('/chat_api.php?action=get_direct_chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: userId })
      });
      const data = await res.json();
      if (data.ok && data.chat_id) {
        navigate(`/chat/${data.chat_id}`);
      }
    } catch (e) {
      console.error(e);
    }
  };

  if (loading || authLoading) {
    return <FriendsSkeleton />;
  }

  const incomingRequests = friends.filter(f => f.status === 'pending' && Number(f.requester_id) !== Number(user.id));
  const outgoingRequests = friends.filter(f => f.status === 'pending' && Number(f.requester_id) === Number(user.id));
  const acceptedFriends = friends.filter(f => f.status === 'accepted');
  const chatCount = acceptedFriends.length + incomingRequests.length + outgoingRequests.length;
  const totalRequests = incomingRequests.length + outgoingRequests.length;
  const isSearching = searchQuery.trim().length > 0;

  const getInitials = (name, fallback = '?') => {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return fallback;
    if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
    return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
  };

  // ════════════════════════════════════════════════════════════════
  // WEBSITE DESKTOP VIEW (!isPWA)
  // ════════════════════════════════════════════════════════════════
  if (!isPWA) {
    return (
      <div className="website-friends-wrapper">
        {/* HERO BANNER */}
        <div className="website-friends-hero">
          <div className="hero-glow-bg" />
          <div className="website-friends-hero-content">
            <span className="hero-badge">👥 {t('nav.friends', 'ԹԻՄ & ԸՆԿԵՐՆԵՐ')}</span>
            <h1>{t('friends.title', 'Ընկերներ և Երաժիշտներ')}</h1>
            <p>{t('friends.subtitle', 'Գտեք Ձեր պաշտամունքի թիմակիցներին, ուղարկեք հարցումներ և կապվեք միմյանց հետ:')}</p>
            
            {/* SEARCH INPUT */}
            <div className="website-friends-search-box">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
              </svg>
              <input 
                ref={searchInputRef}
                type="text"
                placeholder={t('friends.searchPlaceholder', 'Մուտքագրեք անուն կամ էլ. հասցե...')}
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button className="search-clear-btn" onClick={() => setSearchQuery('')}>✕</button>
              )}
            </div>
          </div>
        </div>

        {/* SUMMARY STAT CARDS */}
        <div className="website-friends-stats">
          <div className={`stats-card ${activeTab === 'friends' ? 'active' : ''}`} onClick={() => setActiveTab('friends')}>
            <span className="stats-icon">🤝</span>
            <div>
              <strong>{acceptedFriends.length}</strong>
              <small>{t('friends.tabs.myFriends', 'Իմ Ընկերները')}</small>
            </div>
          </div>

          <div className={`stats-card ${activeTab === 'requests' ? 'active' : ''}`} onClick={() => setActiveTab('requests')}>
            <span className="stats-icon">📩</span>
            <div>
              <strong>{incomingRequests.length}</strong>
              <small>{t('friends.incomingTitle', 'Մուտքային Հայտեր')}</small>
            </div>
          </div>

          <div className="stats-card" onClick={() => navigate('/chats')}>
            <span className="stats-icon">💬</span>
            <div>
              <strong>{acceptedFriends.length}</strong>
              <small>{t('friends.tabs.chats', 'Ակտիվ Զրույցներ')}</small>
            </div>
          </div>
        </div>

        {/* TAB CONTROLS */}
        <div className="website-friends-tabs">
          <button 
            className={`tab-btn ${activeTab === 'friends' && !isSearching ? 'active' : ''}`}
            onClick={() => { setActiveTab('friends'); setSearchQuery(''); }}
          >
            👥 {t('friends.tabs.myFriends', 'Իմ Ընկերները')} ({acceptedFriends.length})
          </button>
          
          <button 
            className={`tab-btn ${activeTab === 'requests' && !isSearching ? 'active' : ''}`}
            onClick={() => { setActiveTab('requests'); setSearchQuery(''); }}
          >
            📩 {t('friends.tabs.requests', 'Հարցումներ')} {totalRequests > 0 && <span className="tab-badge">{totalRequests}</span>}
          </button>

          {isSearching && (
            <button className="tab-btn active">
              🔍 {t('friends.searchResults', 'Որոնման արդյունքներ')} ({searchResults.length})
            </button>
          )}
        </div>

        {/* TAB CONTENT: SEARCH RESULTS */}
        {isSearching && (
          <div className="website-friends-panel">
            {searchResults.length === 0 ? (
              <div className="website-empty-panel">
                <p>🔍 «{searchQuery}» որոնմամբ արդյունք չի գտնվել։</p>
              </div>
            ) : (
              <div className="website-friends-grid">
                {searchResults.map(u => (
                  <div key={u.id} className="website-friend-card">
                    <div className="friend-card-avatar">
                      {getInitials(u.name, 'U')}
                    </div>
                    <div className="friend-card-info">
                      <strong>{u.name}</strong>
                      <span>{u.email}</span>
                    </div>
                    <div className="friend-card-actions">
                      {u.friend_status === 'accepted' ? (
                        <button className="btn-action primary" onClick={() => openChat(u.id)}>
                          💬 {t('friends.chat', 'Զրուցել')}
                        </button>
                      ) : u.friend_status === 'pending' ? (
                        u.is_requester ? (
                          <button className="btn-action secondary" onClick={() => removeFriend(u.id, true)}>
                            ✕ {t('friends.cancelRequest', 'Չեղարկել')}
                          </button>
                        ) : (
                          <button className="btn-action primary" onClick={() => acceptFriend(u.id)}>
                            ✓ {t('friends.acceptRequest', 'Ընդունել')}
                          </button>
                        )
                      ) : (
                        <button className="btn-action primary" onClick={() => addFriend(u.id)}>
                          + {t('friends.addFriend', 'Ավելացնել')}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB CONTENT: ACCEPTED FRIENDS */}
        {!isSearching && activeTab === 'friends' && (
          <div className="website-friends-panel">
            {acceptedFriends.length === 0 ? (
              <div className="website-empty-panel">
                <span className="empty-icon">🤝</span>
                <h3>{t('friends.emptyFriends', 'Ընկերներ դեռ չունեք')}</h3>
                <p>{t('friends.findDesc', 'Օգտագործեք վերևի որոնման դաշտը Ձեր պաշտամունքի թիմակիցներին գտնելու համար:')}</p>
              </div>
            ) : (
              <div className="website-friends-grid">
                {acceptedFriends.map(f => (
                  <div key={f.friend_id} className="website-friend-card">
                    <div className="friend-card-avatar">
                      {getInitials(f.name, 'U')}
                      {Number(f.is_online) === 1 && <span className="online-dot" />}
                    </div>
                    <div className="friend-card-info">
                      <strong>{f.name}</strong>
                      <span>{f.email}</span>
                    </div>
                    <div className="friend-card-actions">
                      <button className="btn-action primary" onClick={() => openChat(f.friend_id)}>
                        💬 {t('friends.chat', 'Զրուցել')}
                      </button>
                      <button className="btn-action secondary danger-hover" onClick={() => removeFriend(f.friend_id)}>
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB CONTENT: REQUESTS */}
        {!isSearching && activeTab === 'requests' && (
          <div className="website-requests-split">
            {/* INCOMING */}
            <div className="website-friends-panel">
              <h3 className="panel-title">📩 {t('friends.incomingTitle', 'Մուտքային Հայտեր')} ({incomingRequests.length})</h3>
              {incomingRequests.length === 0 ? (
                <div className="website-empty-panel">
                  <p>{t('friends.noIncoming', 'Մուտքային հայտեր չկան')}</p>
                </div>
              ) : (
                <div className="website-friends-grid single-col">
                  {incomingRequests.map(f => (
                    <div key={f.friend_id} className="website-friend-card">
                      <div className="friend-card-avatar">{getInitials(f.name, 'U')}</div>
                      <div className="friend-card-info">
                        <strong>{f.name}</strong>
                        <span>{f.email}</span>
                      </div>
                      <div className="friend-card-actions">
                        <button className="btn-action primary" onClick={() => acceptFriend(f.friend_id)}>
                          ✓ {t('friends.accept', 'Ընդունել')}
                        </button>
                        <button className="btn-action secondary" onClick={() => removeFriend(f.friend_id, true)}>
                          ✕ {t('friends.reject', 'Մերժել')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* OUTGOING */}
            <div className="website-friends-panel">
              <h3 className="panel-title">📤 {t('friends.outgoingTitle', 'Ուղարկված Հայտեր')} ({outgoingRequests.length})</h3>
              {outgoingRequests.length === 0 ? (
                <div className="website-empty-panel">
                  <p>{t('friends.noOutgoing', 'Ուղարկված հայտեր չկան')}</p>
                </div>
              ) : (
                <div className="website-friends-grid single-col">
                  {outgoingRequests.map(f => (
                    <div key={f.friend_id} className="website-friend-card">
                      <div className="friend-card-avatar">{getInitials(f.name, 'U')}</div>
                      <div className="friend-card-info">
                        <strong>{f.name}</strong>
                        <span>{f.email}</span>
                      </div>
                      <div className="friend-card-actions">
                        <button className="btn-action secondary" onClick={() => removeFriend(f.friend_id, true)}>
                          ✕ {t('friends.cancel', 'Չեղարկել')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // ════════════════════════════════════════════════════════════════
  // MOBILE APP & PWA DISPLAY (4-Way Design System)
  // ════════════════════════════════════════════════════════════════
  const onlineFriends = acceptedFriends.filter(f => Number(f.is_online) === 1);
  const visibleFriends = onlineOnly ? onlineFriends : acceptedFriends;

  const renderFriendRow = (friend, actions, variant = 'default') => {
    const isOnline = Number(friend.is_online) === 1;
    return (
      <div key={`${variant}-${friend.friend_id}`} className={`friend-list-row ${variant === 'request' ? 'request-row' : ''}`}>
        <button
          type="button"
          className="friend-row-profile-hit"
          onClick={() => {
            triggerHaptic('Light');
            navigate(`/profile/${friend.friend_id}`);
          }}
        >
          <div className="friend-avatar" aria-hidden="true">
            {getInitials(friend.name, 'U')}
            {isOnline && <span className="friend-online-dot" />}
          </div>
          <div className="friend-main">
            <strong>{friend.name}</strong>
            {friend.username && (
              <span className="friend-username">@{friend.username.replace(/^@+/, '')}</span>
            )}
            <span className="friend-sub-email">{friend.email}</span>
          </div>
        </button>
        <div className="friend-row-actions">
          {actions}
        </div>
      </div>
    );
  };

  return (
    <div className="page-container animate-fade-in friends-page friends-app-v2">
      <div className="page-header friends-page-header">
        <div className="friends-title-row">
          <div className="friends-title-left">
            <button
              type="button"
              className="friends-back-btn"
              data-native-route-back="true"
              onClick={() => {
                triggerHaptic('Light');
                navigate(-1);
              }}
              aria-label={t('common.back', 'Վերադառնալ')}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
            <h1 className="page-title">{t('nav.friends', 'Ընկերներ')}</h1>
            <span className="friends-count-pill">{acceptedFriends.length}</span>
          </div>

          <div className="friends-header-actions">
            <button
              type="button"
              className={`friends-icon-btn ${activeTab === 'requests' ? 'active' : ''}`}
              onClick={() => {
                triggerHaptic('Light');
                setSearchQuery('');
                setActiveTab(activeTab === 'requests' ? 'friends' : 'requests');
              }}
              aria-label={t('friends.tabs.requests', 'Հարցումներ')}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M16 11a4 4 0 1 0-8 0"></path>
                <path d="M3 21a7 7 0 0 1 14 0"></path>
                <path d="M19 8v6"></path>
                <path d="M22 11h-6"></path>
              </svg>
              {incomingRequests.length > 0 && (
                <span className="friends-icon-badge">{incomingRequests.length > 9 ? '9+' : incomingRequests.length}</span>
              )}
            </button>
          </div>
        </div>

        {/* Search Input */}
        <div className={`friends-search-pill ${isSearching ? 'active' : ''}`}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8"></circle>
            <path d="m21 21-4.35-4.35"></path>
          </svg>
          <input
            ref={searchInputRef}
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('friends.searchPlaceholder', 'Որոնել անունով, @username-ով կամ էլ․ փոստով…')}
            autoComplete="off"
          />
          {searchingUsers && <span className="friends-search-spinner" aria-hidden="true" />}
          {isSearching && (
            <button
              type="button"
              className="friends-search-clear"
              onClick={() => setSearchQuery('')}
              aria-label={t('friends.cancel', 'Մաքրել')}
            >
              ×
            </button>
          )}
        </div>

        {/* Incoming Requests Alert Banner */}
        {incomingRequests.length > 0 && activeTab !== 'requests' && !isSearching && (
          <button
            type="button"
            className="friends-request-banner"
            onClick={() => {
              triggerHaptic('Light');
              setActiveTab('requests');
            }}
          >
            <span className="friends-banner-left">
              <span className="friends-banner-dot" />
              <span>{t('friends.incomingTitle', 'Նոր ընկերության հայտեր')}</span>
            </span>
            <strong>{incomingRequests.length} ›</strong>
          </button>
        )}

        {/* Quick Online / Recent Friends Strip */}
        {acceptedFriends.length > 0 && !isSearching && (
          <div className="friends-avatar-strip" aria-label={t('friends.tabs.myFriends', 'Իմ ընկերները')}>
            {(onlineFriends.length > 0 ? [...onlineFriends, ...acceptedFriends.filter(f => Number(f.is_online) !== 1)] : acceptedFriends)
              .slice(0, 12)
              .map(friend => (
                <button
                  type="button"
                  key={friend.friend_id}
                  className="friends-avatar-chip"
                  onClick={() => {
                    triggerHaptic('Light');
                    openChat(friend.friend_id);
                  }}
                >
                  <span className="friend-avatar" aria-hidden="true">
                    {getInitials(friend.name, 'U')}
                    {Number(friend.is_online) === 1 && <span className="friend-online-dot" />}
                  </span>
                  <small>{friend.name}</small>
                </button>
              ))}
          </div>
        )}

        {/* Interactive Summary Pills */}
        {!isSearching && (
          <div className="friends-summary">
            <button
              type="button"
              className={`friends-summary-card ${activeTab === 'friends' && !onlineOnly ? 'active' : ''}`}
              onClick={() => {
                triggerHaptic('Light');
                setOnlineOnly(false);
                setActiveTab('friends');
              }}
            >
              <span>{t('friends.tabs.myFriends', 'Ընկերներ')}</span>
              <strong>{acceptedFriends.length}</strong>
            </button>
            <button
              type="button"
              className={`friends-summary-card ${activeTab === 'friends' && onlineOnly ? 'active' : ''}`}
              onClick={() => {
                triggerHaptic('Light');
                setOnlineOnly(true);
                setActiveTab('friends');
              }}
            >
              <span className="friends-stat-online">
                <i className="friends-stat-dot" />
                {t('friends.online', 'Առցանց')}
              </span>
              <strong>{onlineFriends.length}</strong>
            </button>
            <button
              type="button"
              className={`friends-summary-card accent ${activeTab === 'requests' ? 'active' : ''}`}
              onClick={() => {
                triggerHaptic('Light');
                setOnlineOnly(false);
                setActiveTab('requests');
              }}
            >
              <span>{t('friends.tabs.requests', 'Հայտեր')}</span>
              <strong>{totalRequests}</strong>
            </button>
          </div>
        )}
      </div>

      {/* Main Content Panel */}
      <div className="friends-tab-content friends-shell-panel">
        {isSearching && (
          <div className="friends-panel friends-search-panel">
            {searchQuery.trim().length < 2 ? (
              <p className="friends-search-empty">{t('friends.findDesc', 'Մուտքագրեք առնվազն 2 տառ՝ թիմակիցներին գտնելու համար')}</p>
            ) : searchingUsers && searchResults.length === 0 ? (
              <p className="friends-search-empty">{t('common.loading', 'Որոնում…')}</p>
            ) : searchResults.length > 0 ? (
              <div className="friend-list search-results">
                {searchResults.map(u => (
                  <div key={u.id} className="friend-list-row search-row">
                    <button
                      type="button"
                      className="friend-row-profile-hit"
                      onClick={() => {
                        triggerHaptic('Light');
                        navigate(`/profile/${u.id}`);
                      }}
                    >
                      <div className="friend-avatar" aria-hidden="true">
                        {getInitials(u.name, 'U')}
                      </div>
                      <div className="friend-main">
                        <strong>{u.name}</strong>
                        {u.username && (
                          <span className="friend-username">@{u.username.replace(/^@+/, '')}</span>
                        )}
                        <span className="friend-sub-email">{u.email}</span>
                      </div>
                    </button>
                    <div className="friend-row-actions">
                      {u.friend_status === 'accepted' ? (
                        <button
                          type="button"
                          className="friends-pill-btn secondary"
                          onClick={() => {
                            triggerHaptic('Light');
                            openChat(u.id);
                          }}
                        >
                          {t('friends.chat', 'Գրել')}
                        </button>
                      ) : u.friend_status === 'pending' ? (
                        u.is_requester ? (
                          <button
                            type="button"
                            className="friends-pill-btn secondary"
                            onClick={() => {
                              triggerHaptic('Light');
                              removeFriend(u.id, true);
                            }}
                          >
                            {t('friends.cancelRequest', 'Չեղարկել')}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="friends-pill-btn primary"
                            onClick={() => {
                              triggerHaptic('Light');
                              acceptFriend(u.id);
                            }}
                          >
                            {t('friends.acceptRequest', 'Ընդունել')}
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          className="friends-pill-btn primary"
                          onClick={() => {
                            triggerHaptic('Light');
                            addFriend(u.id);
                          }}
                        >
                          + {t('friends.addFriend', 'Ավելացնել')}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="friends-search-empty">{t('friends.searchEmpty', '«{{query}}» որոնմամբ օգտատեր չի գտնվել').replace('{{query}}', searchQuery)}</p>
            )}
          </div>
        )}

        {/* TAB: FRIENDS */}
        {!isSearching && activeTab === 'friends' && (
          <div className="friends-panel">
            {visibleFriends.length === 0 ? (
              <div className="empty-state friends-empty-card">
                <div className="friends-empty-orb" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                    <circle cx="9" cy="7" r="4" />
                    <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                  </svg>
                </div>
                <p>{onlineOnly ? t('friends.noOnlineFriends', 'Այս պահին առցանց ընկերներ չկան') : t('friends.emptyFriends', 'Ընկերներ դեռ չունեք')}</p>
                {onlineOnly ? (
                  <button type="button" className="friends-pill-btn secondary" onClick={() => setOnlineOnly(false)}>
                    {t('friends.showAll', 'Ցուցադրել բոլորին')}
                  </button>
                ) : (
                  <button type="button" className="friends-pill-btn primary" onClick={() => searchInputRef.current?.focus()}>
                    {t('friends.tabs.add', 'Գտնել ընկերներ')}
                  </button>
                )}
              </div>
            ) : (
              <div className="friend-list">
                {visibleFriends.map(f => renderFriendRow(
                  f,
                  <>
                    <button
                      type="button"
                      className="friends-pill-btn primary"
                      onClick={() => {
                        triggerHaptic('Light');
                        openChat(f.friend_id);
                      }}
                    >
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
                      </svg>
                      <span>{t('friends.chat', 'Գրել')}</span>
                    </button>
                    <button
                      type="button"
                      className="friends-remove-icon-btn"
                      onClick={() => {
                        triggerHaptic('Light');
                        removeFriend(f.friend_id);
                      }}
                      aria-label={t('friends.remove', 'Ջնջել')}
                      title={t('friends.remove', 'Ջնջել')}
                    >
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                      </svg>
                    </button>
                  </>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB: REQUESTS */}
        {!isSearching && activeTab === 'requests' && (
          <div className="friends-request-layout">
            <div className="friends-panel">
              <h3 className="friends-section-title">
                {t('friends.incomingTitle', 'Մուտքային հայտեր')} ({incomingRequests.length})
              </h3>
              {incomingRequests.length === 0 ? (
                <p className="friends-muted-message">{t('friends.noIncoming', 'Մուտքային հայտեր չկան')}</p>
              ) : (
                <div className="friend-list request-list">
                  {incomingRequests.map(f => renderFriendRow(
                    f,
                    <>
                      <button
                        type="button"
                        className="friends-pill-btn primary"
                        onClick={() => {
                          triggerHaptic('Light');
                          acceptFriend(f.friend_id);
                        }}
                      >
                        {t('friends.accept', 'Ընդունել')}
                      </button>
                      <button
                        type="button"
                        className="friends-remove-icon-btn"
                        onClick={() => {
                          triggerHaptic('Light');
                          removeFriend(f.friend_id, true);
                        }}
                        aria-label={t('friends.reject', 'Մերժել')}
                      >
                        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <line x1="18" y1="6" x2="6" y2="18" />
                          <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                      </button>
                    </>,
                    'request'
                  ))}
                </div>
              )}
            </div>

            <div className="friends-panel">
              <h3 className="friends-section-title">
                {t('friends.outgoingTitle', 'Ուղարկված հայտեր')} ({outgoingRequests.length})
              </h3>
              {outgoingRequests.length === 0 ? (
                <p className="friends-muted-message">{t('friends.noOutgoing', 'Ուղարկված հայտեր չկան')}</p>
              ) : (
                <div className="friend-list request-list">
                  {outgoingRequests.map(f => renderFriendRow(
                    f,
                    <button
                      type="button"
                      className="friends-pill-btn secondary"
                      onClick={() => {
                        triggerHaptic('Light');
                        removeFriend(f.friend_id, true);
                      }}
                    >
                      {t('friends.cancel', 'Չեղարկել')}
                    </button>,
                    'request'
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
