import { expectedSongSettings, saveSetlistChange } from '../utils/setlistChanges';
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Link, useParams, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { createPortal } from 'react-dom';
import { getLocalizedTitle } from '../utils/titleParser';
import { getSongCoverStyle } from '../utils/songCover';
import { usePageReady } from '../hooks/usePageReady';
import { useIsPWA } from '../hooks/useIsPWA';
import { renderWithChords } from '../utils/chordTransposer';
import PrintStudio from '../components/PrintStudio';
import { broadcastTabMessage, subscribeToTabMessages } from '../utils/webPwaEnhancements';
import {
  addDaysToIsoDate,
  formatSetlistDate,
  getNextSundayDate,
  getNextWeekendDates,
} from '../utils/setlistDate';
import './Setlists.css';
import './SongsApp.css'; // ensure track-list styles are loaded
import './SetlistEditorWebPro.css';

const TEAM_ROLES = [
  'Առաջնորդ',
  'Վոկալ',
  'Բեք վոկալ',
  'Ակուստիկ կիթառ',
  'Էլեկտրո կիթառ',
  'Բաս կիթառ',
  'Կիթառ',
  'Բաս',
  'Ստեղնաշարային',
  'Դաշնամուր',
  'Հարվածային',
  'Պերկուսիա',
  'Ջութակ',
  'Թավջութակ',
  'Սաքսոֆոն',
  'Ֆլեյտա',
  'Հնչյունային օպերատոր',
  'Մեդիա / Պրոյեկտոր',
  'Լուսային օպերատոր',
  'Հաղորդավար',
  'Այլ'
];

export default function SetlistEditorWeb() {
  const { t, language } = useLanguage();
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, loading: authLoading } = useAuth();
  const isPWA = useIsPWA();
  
  const [cachedInitial] = useState(() => {
    try {
      const raw = localStorage.getItem(`wp_setlist_cache_${id}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  const [setlistData, setSetlistData] = useState(() => cachedInitial?.setlist || null);
  const [items, setItems] = useState(() => cachedInitial?.items || []);
  const [loading, setLoading] = useState(() => !cachedInitial);
  usePageReady(loading || authLoading);
  const [error, setError] = useState(null);
  
  const [isSearching, setIsSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [shareAsEditable, setShareAsEditable] = useState(false);
  const [sharedUsers, setSharedUsers] = useState([]);
  const [shareChats, setShareChats] = useState([]);
  const [shareLoading, setShareLoading] = useState(false);
  const [publicShareUrl, setPublicShareUrl] = useState(null);
  const [generatingLink, setGeneratingLink] = useState(false);
  
  const [isTeamModalOpen, setIsTeamModalOpen] = useState(false);
  const [team, setTeam] = useState([]);
  const [teamChatId, setTeamChatId] = useState(null);
  const [teamSaving, setTeamSaving] = useState(false);
  const [friendsList, setFriendsList] = useState([]);
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [userSearchResults, setUserSearchResults] = useState([]);
  
  const [isEditingSettings, setIsEditingSettings] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editDateEnd, setEditDateEnd] = useState('');
  const [editIsDateRange, setEditIsDateRange] = useState(false);
  const [editDesc, setEditDesc] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [isSavingToAccount, setIsSavingToAccount] = useState(false);
  const [isSavesModalOpen, setIsSavesModalOpen] = useState(false);
  const isOwner = setlistData?.access_role === 'owner' || (user && setlistData?.user_id && Number(user.id) === Number(setlistData.user_id));
  const canEdit = setlistData?.can_edit === true || Number(setlistData?.can_edit) === 1;
  const canDelete = isOwner;
  const isEditRoute = location.pathname.endsWith('/edit');

  const allCoUsers = React.useMemo(() => {
    const map = new Map();
    (setlistData?.collaborators || []).forEach(c => {
      map.set(Number(c.user_id), {
        id: c.id,
        user_id: c.user_id,
        user_name: c.user_name,
        user_email: c.user_email,
        can_edit: c.can_edit,
        created_at: c.created_at,
        source: 'collaborator'
      });
    });
    (setlistData?.saved_by || []).forEach(s => {
      const existing = map.get(Number(s.user_id));
      if (existing) {
        existing.save_id = s.save_id;
      } else {
        map.set(Number(s.user_id), {
          save_id: s.save_id,
          user_id: s.user_id,
          user_name: s.user_name,
          user_email: s.user_email,
          can_edit: false,
          created_at: s.created_at,
          source: 'saver'
        });
      }
    });
    (sharedUsers || []).forEach(u => {
      if (u.status === 'active' && u.grantee_user_id) {
        const existing = map.get(Number(u.grantee_user_id));
        if (existing) {
          existing.id = u.id || existing.id;
          existing.can_edit = u.can_edit !== undefined ? u.can_edit : existing.can_edit;
        } else {
          map.set(Number(u.grantee_user_id), {
            id: u.id,
            user_id: u.grantee_user_id,
            user_name: u.grantee_name || u.email,
            user_email: u.email || '',
            can_edit: u.can_edit,
            created_at: u.created_at,
            source: 'collaborator'
          });
        }
      }
    });
    return Array.from(map.values());
  }, [setlistData?.collaborators, setlistData?.saved_by, sharedUsers]);
  
  const totalDuration = items.reduce((sum, item) => sum + (parseInt(item.duration) || 0), 0);

  const [editingItem, setEditingItem] = useState(null);
  const [itemForm, setItemForm] = useState({ duration: '', bpm: '', capo: '', target_key: '', notes: '', title: '', transition_type: '' });
  const [isPrintOpen, setIsPrintOpen] = useState(false);
  const [isQuickDrawerOpen, setIsQuickDrawerOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [quickResults, setQuickResults] = useState([]);
  const [quickLoading, setQuickLoading] = useState(false);
  const [draggingItemId, setDraggingItemId] = useState(null);
  const [dropTargetItemId, setDropTargetItemId] = useState(null);
  const quickSearchTimerRef = useRef(null);

  const printDocuments = useMemo(() => {
    return items
      .reduce((state, item, index) => {
        if (item.item_type === 'section') {
          return {
            sectionTitle: item.title || '',
            documents: state.documents,
          };
        }
        const title = getLocalizedTitle(item, language);
        return {
          sectionTitle: state.sectionTitle,
          documents: [
            ...state.documents,
            {
              id: item.id || `${item.song_id}-${index}`,
              title: state.sectionTitle ? `${state.sectionTitle} / ${title}` : title,
              artist: item.artist || item.song_artist,
              key: item.target_key || item.song_key,
              bpm: item.bpm || item.original_bpm,
              chords: item.chords ? renderWithChords(item.chords, 0, false) : '',
              lyrics: item.lyrics || '',
            },
          ],
        };
      }, { sectionTitle: '', documents: [] })
      .documents;
  }, [items, language]);
  
  const openItemEdit = (item, e) => {
    e.stopPropagation();
    setEditingItem(item);
    
    const validBpm = (item.bpm && parseInt(item.bpm) > 0) 
      ? item.bpm 
      : (item.original_bpm && parseInt(item.original_bpm) > 0 ? item.original_bpm : '');

    setItemForm({
      title: item.title || '',
      duration: item.duration || '',
      bpm: validBpm,
      capo: item.capo ?? '',
      target_key: item.target_key || '',
      notes: item.notes || '',
      transition_type: item.transition_type || ''
    });
  };

  const closeItemEdit = () => setEditingItem(null);

  const handleItemEditSubmit = async (e) => {
    e.preventDefault();
    try {
      const data = await saveSetlistChange('update_setlist_item', {
        item_id: editingItem.id,
        ...itemForm,
        expected_item: expectedSongSettings(editingItem),
      }, t);
      if (data.ok) {
        setEditingItem(null);
        fetchSetlist();
      } else if (!data.cancelled) {
        alert(data.error || t('setlists.errorOccurred'));
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchSetlist = () => {
    fetch(`/setlists_api.php?action=get_setlist_items&setlist_id=${id}`)
      .then(res => {
        if (!res.ok) throw new Error('Failed to fetch setlist');
        return res.json();
      })
      .then(data => {
        if (data.error) throw new Error(data.error);
        setSetlistData(data.setlist);
        setItems(data.items || []);
        if (Array.isArray(data.team)) setTeam(data.team);
        if (data.chat_id) setTeamChatId(data.chat_id);
        else if (data.chat_id === 0) setTeamChatId(null);
        try {
          localStorage.setItem(`wp_setlist_cache_${id}`, JSON.stringify({
            setlist: data.setlist,
            items: data.items || [],
            team: data.team || [],
            chat_id: data.chat_id
          }));
        } catch {}
        setLoading(false);
      })
      .catch(err => {
        console.error(err);
        if (!setlistData) {
          setError(t('setlists.errorFetch'));
        }
        setLoading(false);
      });
  };

  useEffect(() => {
    const unsubscribe = subscribeToTabMessages((msg) => {
      if (msg.action === 'SETLIST_UPDATED' && String(msg.payload?.setlistId) === String(id)) {
        fetchSetlist();
      }
    });
    return unsubscribe;
  }, [id]);

  const fetchTeam = useCallback(() => {
    if (!id) return;
    fetch(`/setlists_api.php?action=get_setlist_team&setlist_id=${id}`)
      .then(res => res.json())
      .then(data => {
        if (data.ok) {
          setTeam(data.team || []);
          if (data.chat_id) setTeamChatId(data.chat_id);
          else if (data.chat_id === 0) setTeamChatId(null);
        }
      })
      .catch(() => {});
  }, [id]);

  useEffect(() => {
    if (authLoading) return;
    fetchSetlist();
    fetchTeam();
  }, [id, authLoading, fetchTeam]);

  useEffect(() => {
    const handleSync = () => {
      fetchSetlist();
      fetchTeam();
    };
    window.addEventListener('focus', handleSync);
    window.addEventListener('worship:setlists-changed', handleSync);
    const handleVis = () => {
      if (document.visibilityState === 'visible') handleSync();
    };
    document.addEventListener('visibilitychange', handleVis);
    return () => {
      window.removeEventListener('focus', handleSync);
      window.removeEventListener('worship:setlists-changed', handleSync);
      document.removeEventListener('visibilitychange', handleVis);
    };
  }, [fetchTeam]);

  const handleSearch = (e) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    
    fetch(`/setlists_api.php?action=search_songs&q=${encodeURIComponent(searchQuery)}`)
      .then(res => res.json())
      .then(data => {
        setSearchResults(Array.isArray(data) ? data : []);
      })
      .catch(err => console.error(err));
  };

  const openShareModal = async (e) => {
    if (e) {
      e.stopPropagation();
      e.preventDefault();
    }
    setIsShareModalOpen(true);
    setShareAsEditable(false);
    setShareLoading(true);
    try {
      const [chatRes, statusRes, accessRes] = await Promise.all([
        fetch('/chat_api.php?action=list_chats'),
        fetch(`/setlists_api.php?action=get_share_status&setlist_id=${id}`),
        fetch(`/setlists_api.php?action=list_setlist_access&setlist_id=${id}`)
      ]);
      
      const chatData = await chatRes.json();
      if (chatData.ok) setShareChats(chatData.chats || []);
      
      const statusData = await statusRes.json();
      if (statusData.ok && statusData.share_url) {
        setPublicShareUrl(statusData.share_url);
      } else {
        setPublicShareUrl(null);
      }

      const accessData = await accessRes.json();
      if (Array.isArray(accessData)) {
        setSharedUsers(accessData);
      } else if (accessData.ok) {
        setSharedUsers(accessData.access || accessData.users || []);
      }
    } catch (err) {
      console.error(err);
    }
    setShareLoading(false);
  };

  const handleGeneratePublicLink = async () => {
    setGeneratingLink(true);
    try {
      const res = await fetch('/setlists_api.php?action=generate_share_link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setlist_id: id }),
      });
      const data = await res.json();
      if (data.ok && (data.share_url || data.token || data.share_token)) {
        const url = data.share_url || `/setlists/public?token=${data.token || data.share_token}`;
        setPublicShareUrl(url);
      } else {
        alert(data.error || 'Failed to generate link');
      }
    } catch (e) {
      console.error(e);
      alert('Network error');
    }
    setGeneratingLink(false);
  };

  const handleCopyPublicLink = () => {
    if (!publicShareUrl) return;
    const fullUrl = window.location.origin + publicShareUrl;
    navigator.clipboard.writeText(fullUrl).then(() => {
      alert(t('songView.linkCopied', 'Հղումը պատճենվեց'));
    }).catch(() => {
      alert('Failed to copy');
    });
  };

  const handleShareToChat = async (chatId) => {
    try {
      const res = await fetch('/chat_api.php?action=send_message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, message: '', setlist_id: id, can_edit: shareAsEditable }),
      });
      const data = await res.json();
      if (data.ok) {
        setIsShareModalOpen(false);
        alert(t('chat.sent', 'Ուղարկված է'));
      } else {
        alert('Error: ' + data.error);
      }
    } catch (e) {
      alert('Network error');
    }
  };

  const handleToggleUserPermission = async (granteeUserId, currentCanEdit, accessId) => {
    try {
      const res = await fetch('/setlists_api.php?action=set_user_edit_permission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          setlist_id: id,
          grantee_user_id: granteeUserId,
          access_id: accessId,
          can_edit: !currentCanEdit
        })
      });
      const data = await res.json();
      if (data.ok) {
        setSharedUsers(prev => prev.map(u => (Number(u.grantee_user_id) === Number(granteeUserId) || Number(u.id) === Number(accessId)) ? { ...u, can_edit: !currentCanEdit } : u));
        setSetlistData(prev => {
          if (!prev || !prev.collaborators) return prev;
          return {
            ...prev,
            collaborators: prev.collaborators.map(c => (Number(c.user_id) === Number(granteeUserId) || Number(c.id) === Number(accessId)) ? { ...c, can_edit: !currentCanEdit } : c)
          };
        });
      } else {
        alert(data.error || 'Failed to update permission');
      }
    } catch (e) {
      alert('Network error');
    }
  };

  const handleRevokeUserAccess = async (accessId, granteeUserId, userName = '', saveId = 0) => {
    const displayName = userName ? `«${userName}»-ին` : 'այս օգտատիրոջը';
    if (!confirm(`Հեռացնե՞լ ${displayName} երգացանկի համատեղ օգտագործողների ցանկից:`)) return;
    try {
      const res = await fetch('/setlists_api.php?action=revoke_setlist_access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          setlist_id: id,
          access_id: accessId,
          grantee_user_id: granteeUserId,
          user_id: granteeUserId,
          save_id: saveId
        })
      });
      const data = await res.json();
      if (data.ok) {
        setSharedUsers(prev => prev.filter(u => (granteeUserId ? Number(u.grantee_user_id) !== Number(granteeUserId) : true) && (accessId ? Number(u.id) !== Number(accessId) : true)));
        setSetlistData(prev => {
          if (!prev) return prev;
          const nextCollabs = (prev.collaborators || []).filter(c => (granteeUserId ? Number(c.user_id) !== Number(granteeUserId) : true) && (accessId ? Number(c.id) !== Number(accessId) : true));
          const nextSaved = (prev.saved_by || []).filter(s => (granteeUserId ? Number(s.user_id) !== Number(granteeUserId) : true) && (saveId ? Number(s.save_id) !== Number(saveId) : true));
          return {
            ...prev,
            collaborators: nextCollabs,
            collaborators_count: nextCollabs.length,
            saved_by: nextSaved,
            saves_count: nextSaved.length
          };
        });
        // Refresh from server to get fully accurate state
        fetchSetlist();
      } else {
        alert(data.error || 'Failed to remove user');
      }
    } catch (e) {
      alert('Network error');
    }
  };

  const handleSaveToMyAccount = async () => {
    if (!user) {
      navigate(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      return;
    }
    if (isSavingToAccount) return;
    setIsSavingToAccount(true);
    try {
      const res = await fetch('/setlists_api.php?action=save_shared_setlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setlist_id: id }),
      });
      const data = await res.json();
      if (data.ok) {
        fetchSetlist();
      } else {
        alert(data.error || t('setlists.errorDuplicate', 'Չհաջողվեց պահպանել երգացանկը'));
      }
    } catch (err) {
      console.error(err);
      alert('Network error');
    } finally {
      setIsSavingToAccount(false);
    }
  };

  const openTeamModal = async (e) => {
    if (e) e.stopPropagation();
    setIsTeamModalOpen(true);
    setUserSearchQuery('');
    setUserSearchResults([]);
    setFriendsLoading(true);
    try {
      const [teamRes, friendsRes] = await Promise.all([
        fetch(`/setlists_api.php?action=get_setlist_team&setlist_id=${id}`),
        fetch('/friends_api.php?action=get_friends')
      ]);
      const [teamData, friendsData] = await Promise.all([teamRes.json(), friendsRes.json()]);
      if (teamData.ok) {
        setTeam(teamData.team || []);
        if (teamData.chat_id) setTeamChatId(teamData.chat_id);
        else if (teamData.chat_id === 0) setTeamChatId(null);
      }
      if (friendsData.ok) setFriendsList(friendsData.friends || []);
    } catch (err) {
      console.error(err);
    } finally {
      setFriendsLoading(false);
    }
  };

  const handleUserSearch = async (e) => {
    if (e) e.preventDefault();
    if (!userSearchQuery.trim()) {
      setUserSearchResults([]);
      return;
    }
    try {
      const res = await fetch(`/friends_api.php?action=search_users&q=${encodeURIComponent(userSearchQuery)}`);
      const data = await res.json();
      if (data.ok) setUserSearchResults(data.users || []);
    } catch (err) {
      console.error(err);
    }
  };

  const addTeamMember = (u) => {
    const uid = Number(u.id || u.user_id || u.friend_id || 0);
    if (!uid) return;
    if (team.some(t => Number(t.user_id) === uid)) return;
    const name = u.name || u.username || 'Անդամ';
    setTeam(prev => [...prev, { user_id: uid, user_name: name, role_name: 'Վոկալ' }]);
    setUserSearchResults([]);
    setUserSearchQuery('');
  };

  const removeTeamMember = (userId) => {
    setTeam(prev => prev.filter(t => Number(t.user_id) !== Number(userId)));
  };

  const updateTeamRole = (userId, role) => {
    setTeam(prev => prev.map(t => Number(t.user_id) === Number(userId) ? { ...t, role_name: role } : t));
  };

  const handleSaveTeam = async () => {
    setTeamSaving(true);
    try {
      const res = await fetch('/setlists_api.php?action=manage_setlist_team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setlist_id: id, team })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to save team');
      }
      if (data.chat_id) setTeamChatId(data.chat_id);

      // Re-fetch to ensure fresh synchronized state
      const verifyRes = await fetch(`/setlists_api.php?action=get_setlist_team&setlist_id=${id}`);
      const verifyData = await verifyRes.json();
      if (verifyData.ok) {
        setTeam(verifyData.team || []);
        if (verifyData.chat_id) setTeamChatId(verifyData.chat_id);
        else if (verifyData.chat_id === 0) setTeamChatId(null);
      }

      setIsTeamModalOpen(false);
      window.dispatchEvent(new CustomEvent('worship:setlists-changed', { detail: { setlist_id: id } }));
      alert(language === 'am' ? '✓ Թիմը հաջողությամբ պահպանվեց, նոր անդամները ծանուցվեցին խմբային չաթում' : '✓ Team successfully saved and notified in team group chat');
    } catch (err) {
      console.error(err);
      alert(language === 'am' ? `Չհաջողվեց պահպանել թիմը․ ${err.message}` : `Could not save team: ${err.message}`);
    } finally {
      setTeamSaving(false);
    }
  };

  const addSong = async (songId) => {
    try {
      const res = await fetch('/setlists_api.php?action=add_song_to_setlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setlist_id: id, song_id: songId })
      });
      const data = await res.json();
      if (data.ok) {
        setIsSearching(false);
        setSearchQuery('');
        setSearchResults([]);
        fetchSetlist(); // refresh list
        broadcastTabMessage('SETLIST_UPDATED', { setlistId: id });
      } else {
        alert(data.error || t('setlists.errorOccurred'));
      }
    } catch (err) {
      console.error(err);
    }
  };

  const persistReorder = async (nextItems) => {
    const data = await saveSetlistChange('reorder_setlist_items', {
      setlist_id: id,
      expected_order: items.map((item) => item.id),
      items: nextItems.map((item, index) => ({ id: item.id, position: index + 1 })),
    }, t, items);
    if (!data.ok) {
      if (!data.cancelled) alert(data.error || t('setlists.errorOccurred'));
      fetchSetlist();
      return;
    }
    broadcastTabMessage('SETLIST_UPDATED', { setlistId: id });
  };

  const reorderByItemId = async (sourceId, targetId) => {
    if (!canEdit || !sourceId || !targetId || sourceId === targetId) return;
    const sourceIndex = items.findIndex(item => String(item.id) === String(sourceId));
    const targetIndex = items.findIndex(item => String(item.id) === String(targetId));
    if (sourceIndex < 0 || targetIndex < 0) return;

    const nextItems = [...items];
    const [moved] = nextItems.splice(sourceIndex, 1);
    nextItems.splice(targetIndex, 0, moved);
    setItems(nextItems);
    try {
      await persistReorder(nextItems);
    } catch (err) {
      console.error(err);
      fetchSetlist();
    }
  };

  const addSection = async () => {
    const title = window.prompt(t('setlists.sectionTitlePrompt', 'Մուտքագրեք բաժնի անվանումը (օր.՝ Սկիզբ, Քարոզ)'));
    if (!title) return;
    try {
      const res = await fetch('/setlists_api.php?action=add_section_to_setlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setlist_id: id, title: title })
      });
      const data = await res.json();
      if (data.ok) {
        fetchSetlist();
      } else {
        alert(data.error || t('setlists.errorOccurred'));
      }
    } catch (err) {
      console.error(err);
    }
  };
  
  const removeItem = async (itemId, e) => {
    if (e) e.stopPropagation();
    if (!window.confirm(t('setlists.confirmRemove'))) return;
    try {
      const res = await fetch('/setlists_api.php?action=remove_setlist_item', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item_id: itemId })
      });
      const data = await res.json();
      if (data.ok) {
        setItems(prev => prev.filter(i => i.id !== itemId));
        broadcastTabMessage('SETLIST_UPDATED', { setlistId: id });
      }
    } catch (err) {
      console.error(err);
    }
  };

  const moveItem = async (index, direction, e) => {
    if (e) e.stopPropagation();
    if (direction === 'up' && index === 0) return;
    if (direction === 'down' && index === items.length - 1) return;

    const newItems = [...items];
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    
    [newItems[index], newItems[targetIndex]] = [newItems[targetIndex], newItems[index]];
    setItems(newItems);

    try {
      await persistReorder(newItems);
    } catch (err) {
      console.error(err);
      fetchSetlist(); // revert on error
    }
  };

  const handleDeleteSetlist = async () => {
    const confirmMsg = isOwner
      ? t('setlists.confirmDelete', 'Are you sure you want to delete this setlist? This action cannot be undone.')
      : t('setlists.confirmRemoveFromMyList', 'Հեռացնե՞լ այս երգացանկը Ձեր հաշվից (համատեղ երգացանկը կմնա հեղինակի մոտ)։');
    if (!window.confirm(confirmMsg)) return;
    try {
      const res = await fetch('/setlists_api.php?action=delete_setlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setlist_id: id })
      });
      const data = await res.json();
      if (data.ok) {
        navigate('/setlists');
      } else {
        alert(data.error || t('setlists.errorOccurred'));
      }
    } catch (err) {
      alert(t('setlists.networkError', 'Network error'));
    }
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editName.trim() || editSaving) return;
    setEditSaving(true);
    try {
      const res = await fetch('/setlists_api.php?action=update_setlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          setlist_id: id,
          name: editName,
          description: editDesc,
          service_date: editDate,
          service_date_end: editIsDateRange && editDateEnd && editDateEnd !== editDate ? editDateEnd : '',
          service_type: setlistData.service_type || ''
        })
      });
      const data = await res.json();
      if (data.ok) {
        closeEditModal();
        fetchSetlist();
      } else {
        alert(data.error || t('setlists.errorOccurred'));
      }
    } catch (err) {
      console.error(err);
      alert(t('setlists.networkError', 'Network error'));
    } finally {
      setEditSaving(false);
    }
  };
  
  const prepareEditModal = () => {
    if (!setlistData || !canEdit) return;
    setEditName(setlistData.name || '');
    const startVal = String(setlistData.service_date || '').slice(0, 10);
    const endVal = String(setlistData.service_date_end || '').slice(0, 10);
    setEditDate(startVal);
    setEditDateEnd(endVal);
    setEditIsDateRange(Boolean(endVal && endVal !== startVal));
    setEditDesc(setlistData.description || '');
    setIsEditingSettings(true);
  };

  const closeEditModal = () => {
    setIsEditingSettings(false);
    if (isEditRoute) {
      navigate(`/setlists/${id}`, { replace: true });
    }
  };

  useEffect(() => {
    if (!isEditRoute) {
      setIsEditingSettings(false);
      return;
    }
    if (!setlistData) return;
    if (!canEdit) {
      navigate(`/setlists/${id}`, { replace: true });
      return;
    }
    setEditName(setlistData.name || '');
    const startVal = String(setlistData.service_date || '').slice(0, 10);
    const endVal = String(setlistData.service_date_end || '').slice(0, 10);
    setEditDate(startVal);
    setEditDateEnd(endVal);
    setEditIsDateRange(Boolean(endVal && endVal !== startVal));
    setEditDesc(setlistData.description || '');
    setIsEditingSettings(true);
  }, [canEdit, id, isEditRoute, navigate, setlistData]);

  useEffect(() => {
    if (!isEditingSettings) return undefined;
    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
    };
  }, [isEditingSettings]);

  useEffect(() => {
    const openPrintStudio = () => setIsPrintOpen(true);
    window.addEventListener('worship:open-print-studio', openPrintStudio);
    return () => window.removeEventListener('worship:open-print-studio', openPrintStudio);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setIsQuickDrawerOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (!isQuickDrawerOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.body.classList.add('quick-drawer-open');
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.classList.remove('quick-drawer-open');
    };
  }, [isQuickDrawerOpen]);

  useEffect(() => {
    if (!isQuickDrawerOpen) return undefined;
    window.clearTimeout(quickSearchTimerRef.current);
    const query = quickQuery.trim();
    if (!query) {
      return undefined;
    }

    quickSearchTimerRef.current = window.setTimeout(() => {
      setQuickLoading(true);
      fetch(`/setlists_api.php?action=search_songs&q=${encodeURIComponent(query)}`)
        .then(res => res.json())
        .then(data => setQuickResults(Array.isArray(data) ? data.slice(0, 10) : []))
        .catch(err => console.error(err))
        .finally(() => setQuickLoading(false));
    }, 220);

    return () => window.clearTimeout(quickSearchTimerRef.current);
  }, [isQuickDrawerOpen, quickQuery]);

  if (authLoading || loading) {
    return null;
  }

  if (error || !setlistData) {
    return (
      <div className="setlists-page">
        <div className="sl-placeholder empty-state animate-fade-in" style={{textAlign: 'center', padding: '60px 20px'}}>
          <div style={{fontSize: '48px', marginBottom: '16px', opacity: 0.8}}>🎵</div>
          <h3 style={{marginBottom: '8px', color: 'var(--color-text-primary, #ffffff)'}}>
            {error || t('setlists.notFound', 'Երգացանկը չի գտնվել')}
          </h3>
          <p style={{color: 'var(--color-text-secondary, rgba(255,255,255,0.6))', maxWidth: '420px', margin: '0 auto 20px', fontSize: '14px', lineHeight: '1.5'}}>
            {!user 
              ? t('setlists.loginToViewPrivate', 'Եթե այս երգացանկը մասնավոր է, խնդրում ենք մուտք գործել ձեր հաշիվ:')
              : t('setlists.checkUrlOrAccess', 'Ստուգեք հղումը կամ համոզվեք, որ ունեք մուտքի իրավունք:')}
          </p>
          <div style={{display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap'}}>
            {!user && (
              <button 
                className="btn btn-primary" 
                onClick={() => navigate(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`)}
              >
                {t('common.login', 'Մուտք')}
              </button>
            )}
            <button className="btn btn-secondary" onClick={() => navigate('/setlists')}>
              {t('setlists.goBack', 'Գնալ Հետ')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`setlists-page animate-fade-in ${!isPWA ? 'setlist-editor-pro' : ''}`}>
      {/* Editor Header */}
      <div className="sle-header">
        <div className="sle-top-row">
          <button className="sle-back-btn" onClick={() => navigate('/setlists')} title="Գնալ հետ">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2">
              <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
          </button>
          
          <div className="sle-title-block">
            <div className="sle-title-row">
              <h2 className="sle-title-text">{setlistData.name}</h2>
              <div className="sle-actions-group">
                {canEdit && (
                  <Link to={`/setlists/${id}/edit`} className="sle-icon-btn" onClick={prepareEditModal} aria-label={t('setlists.edit')} title={t('setlists.edit')}>
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M12 20h9"></path>
                      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
                    </svg>
                  </Link>
                )}
                <button type="button" className="sle-icon-btn sle-icon-btn--live" onClick={() => navigate(`/setlists/${id}/live`)} title="Live Ռեժիմ">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
                </button>
                <button type="button" className="sle-icon-btn" onClick={openShareModal} title={t('setlists.share', 'Կիսվել երգացանկով')}>
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line></svg>
                </button>
                <button type="button" className="sle-icon-btn" onClick={() => setIsPrintOpen(true)} title="Տպել (Print)">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
                </button>
              </div>
            </div>
            
            <div className="sle-meta-row">
              {setlistData.service_date && (
                <span className="sle-date-text">
                  📅 {formatSetlistDate(setlistData.service_date, setlistData.service_date_end)}
                </span>
              )}
              {totalDuration > 0 && (
                <span className="sle-duration-chip">
                  ⏱ {totalDuration} րոպե
                </span>
              )}
              {team.length > 0 && (
                <button
                  type="button"
                  className="sle-stat-chip sle-stat-chip--clickable"
                  onClick={openTeamModal}
                  title="Երգացանկի թիմը"
                >
                  👥 {team.length} {t('setlists.teamMembersCount', 'թիմի անդամ')}
                </button>
              )}
              {teamChatId && (
                <button
                  type="button"
                  className="sle-stat-chip sle-stat-chip--clickable"
                  onClick={() => navigate(`/chat/${teamChatId}`)}
                  style={{ color: '#818cf8', borderColor: 'rgba(129, 140, 248, 0.4)' }}
                  title="Բացել թիմային չաթը"
                >
                  💬 Թիմի չաթ
                </button>
              )}
              {isOwner && (
                <>
                  <span className="sle-stat-chip" title={t('setlists.viewsCountTooltip', 'Դիտումների քանակ հղումով')}>
                    👁 {setlistData.views_count || 0} {t('setlists.viewsCount', 'դիտում')}
                  </span>
                  {(allCoUsers.length > 0 || (setlistData.saves_count && setlistData.saves_count > 0) || (setlistData.collaborators_count && setlistData.collaborators_count > 0)) && (
                    <button
                      type="button"
                      className="sle-stat-chip sle-stat-chip--clickable"
                      onClick={() => setIsSavesModalOpen(true)}
                      title="Տեսնել և կառավարել համատեղ օգտագործողներին"
                    >
                      🤝 {allCoUsers.length || setlistData.collaborators_count || setlistData.saves_count} {t('setlists.coUsersCount', 'մասնակից')}
                      <span style={{ fontSize: '11px', opacity: 0.8, marginLeft: '2px' }}>👥</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {canEdit && (
          <div className="sle-controls-row">
            <button className="btn btn-secondary sle-btn" onClick={openTeamModal}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>
              Թիմ {team.length > 0 ? `(${team.length})` : ''}
            </button>
            {teamChatId && (
              <button
                type="button"
                className="btn btn-secondary sle-btn"
                onClick={() => navigate(`/chat/${teamChatId}`)}
                style={{ color: '#818cf8', borderColor: 'rgba(129, 140, 248, 0.4)' }}
                title="Բացել թիմային չաթը"
              >
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
                Թիմի չաթ
              </button>
            )}
            <button className="btn btn-secondary sle-btn" onClick={addSection}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 12h16M4 6h16M4 18h16"></path></svg>
              Ավելացնել Բաժին
            </button>
            <button className="btn btn-secondary sle-btn" type="button" onClick={() => setIsQuickDrawerOpen(true)}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6h16M4 12h10M4 18h7"></path><path d="M18 15v6M15 18h6"></path></svg>
              Արագ ավելացում
            </button>
            <button className="btn btn-primary sle-btn sle-btn--add-song" onClick={() => setIsSearching(!isSearching)}>
              {isSearching ? (
                <><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg> {t('setlists.closeSearch', 'Փակել')}</>
              ) : (
                <><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg> {t('setlists.addSong', 'Ավելացնել Երգ')}</>
              )}
            </button>
          </div>
        )}
      </div>

      {!isOwner && (
        <div className="sle-shared-banner animate-fade-in" style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          padding: '14px 20px',
          marginBottom: '24px',
          borderRadius: '16px',
          background: 'rgba(0, 212, 255, 0.08)',
          border: '1px solid rgba(0, 212, 255, 0.25)',
          color: '#ffffff'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
            <span style={{ fontSize: '24px' }}>📋</span>
            <div>
              <div style={{ fontSize: '15px', fontWeight: 700 }}>
                {t('setlists.sharedSetlistBannerTitle', 'Համատեղ երգացանկ')}
              </div>
              <div style={{ fontSize: '12.5px', color: 'rgba(255, 255, 255, 0.7)' }}>
                {setlistData.owner_name
                  ? `${t('setlists.author', 'Հեղինակ')}՝ ${setlistData.owner_name} • ${canEdit ? t('setlists.canEditMode', 'Խմբագրման իրավունքով') : t('setlists.readOnlyMode', 'Դիտման ռեժիմ (խմբագրումը թույլատրում է ստեղծողը)')}`
                  : (canEdit ? t('setlists.canEditMode', 'Խմբագրման իրավունքով') : t('setlists.readOnlyMode', 'Դիտման ռեժիմ'))}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {setlistData.is_saved ? (
              <>
                <div style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '13px',
                  padding: '7px 16px',
                  borderRadius: '20px',
                  fontWeight: 600,
                  background: 'rgba(0, 212, 255, 0.15)',
                  color: '#00d4ff',
                  border: '1px solid rgba(0, 212, 255, 0.3)',
                  whiteSpace: 'nowrap'
                }}>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  <span>{t('setlists.savedInYourAccount', 'Պահպանված է ձեր հաշվում')}</span>
                </div>
                <button
                  type="button"
                  onClick={handleDeleteSetlist}
                  title={t('setlists.removeFromMyList', 'Հեռացնել իմ ցանկից')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '13px',
                    padding: '7px 14px',
                    borderRadius: '20px',
                    fontWeight: 600,
                    background: 'rgba(255, 68, 68, 0.12)',
                    color: '#ff6b6b',
                    border: '1px solid rgba(255, 68, 68, 0.35)',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="3 6 5 6 21 6"></polyline>
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                  </svg>
                  <span>{t('setlists.removeFromMyList', 'Հեռացնել իմ ցանկից')}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleSaveToMyAccount}
                disabled={isSavingToAccount}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '13px',
                  padding: '7px 18px',
                  borderRadius: '20px',
                  fontWeight: 600,
                  background: 'linear-gradient(135deg, #00d4ff, #0072ff)',
                  color: '#ffffff',
                  border: 'none',
                  cursor: isSavingToAccount ? 'wait' : 'pointer',
                  boxShadow: '0 2px 10px rgba(0, 212, 255, 0.35)',
                  whiteSpace: 'nowrap'
                }}
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
                  <polyline points="17 21 17 13 7 13 7 21"></polyline>
                  <polyline points="7 3 7 8 15 8"></polyline>
                </svg>
                <span>{isSavingToAccount ? t('setlists.saving', 'Պահպանվում է...') : t('setlists.saveToAccount', 'Պահպանել իմ հաշվում')}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {setlistData.description && (
        <div style={{ marginBottom: '24px', color: 'var(--color-text-secondary)', fontSize: '0.95rem', background: 'var(--color-surface)', padding: '16px', borderRadius: '16px', border: '1px solid var(--color-surface-hover)' }}>
          {setlistData.description}
        </div>
      )}
      
      {/* Search Panel */}
      {isSearching && (
        <div className="search-box" style={{ marginBottom: '24px', background: 'var(--color-surface-hover)' }}>
          <form onSubmit={handleSearch} style={{ display: 'flex', width: '100%', gap: '12px' }}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" style={{ alignSelf: 'center' }}>
              <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
            <input 
              type="text" 
              placeholder={t('setlists.searchPlaceholder')}
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              autoFocus
            />
            <button type="submit" className="btn btn-primary" style={{ padding: '8px 16px', borderRadius: '12px', height: '100%' }}>{t('setlists.searchBtn', 'Որոնել')}</button>
          </form>
        </div>
      )}

      {/* Search Results */}
      {isSearching && searchResults.length > 0 && (
        <div className="track-list" style={{ marginBottom: '32px', paddingBottom: '24px', borderBottom: '1px solid var(--color-surface-hover)' }}>
          <h4 style={{ margin: '0 0 12px 0', color: 'var(--color-text-secondary)' }}>{t('setlists.searchResults')}</h4>
          {searchResults.map((song, idx) => (
            <div key={song.id} className="track-item" style={{ background: 'var(--color-surface-hover)' }}>
              <div
                className="track-cover"
                style={getSongCoverStyle(song.id || idx, song.title || song.song_key || '')}
              >
                {song.title?.charAt(0)?.toUpperCase()}
              </div>
              <div className="track-info">
                <span className="track-title">{getLocalizedTitle(song, language)}</span>
                <span className="track-artist">{song.artist || t('songs.unknownArtist')}</span>
                {song.last_played_date && (
                  <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--color-primary)', marginTop: '4px' }}>
                    📅 Վերջին անգամ՝ {song.last_played_date}
                  </span>
                )}
              </div>
              <div className="track-actions">
                <button className="btn btn-primary" onClick={() => addSong(song.id)} style={{ padding: '6px 12px', fontSize: '0.85rem', borderRadius: '12px' }}>
                  {t('setlists.addBtn', 'Ավելացնել')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Edit Item Modal */}
      {editingItem && createPortal(
        <div className="sl-modal-overlay" onClick={closeItemEdit}>
          <div className="sl-modal" onClick={e => e.stopPropagation()}>
            <div className="sl-modal-header">
              <h2>{editingItem.item_type === 'section' ? 'Խմբագրել բաժինը' : 'Խմբագրել երգը'}</h2>
              <button type="button" className="sl-modal-close" onClick={closeItemEdit}>✕</button>
            </div>
            
            <form onSubmit={handleItemEditSubmit}>
              {editingItem.item_type === 'section' && (
                <div className="sl-form-group">
                  <label>Անվանում</label>
                  <input type="text" className="sl-input" value={itemForm.title} onChange={e => setItemForm({...itemForm, title: e.target.value})} required />
                </div>
              )}
              
              <div className="sl-form-group">
                <label>Տևողություն (րոպե)</label>
                <input type="number" className="sl-input" value={itemForm.duration} onChange={e => setItemForm({...itemForm, duration: e.target.value})} min="0" placeholder="Օր.՝ 5" />
              </div>

              {editingItem.item_type === 'song' && (
                <>
                  <div className="sl-form-group">
                    <label>BPM</label>
                    <input type="number" className="sl-input" value={itemForm.bpm} onChange={e => setItemForm({...itemForm, bpm: e.target.value})} placeholder="Օր. 120" />
                  </div>
                  <div className="sl-form-group">
                    <label>Անցում հաջորդին (Transition)</label>
                    <select className="sl-input" value={itemForm.transition_type} onChange={e => setItemForm({...itemForm, transition_type: e.target.value})}>
                      <option value="">(Առանց նշումի)</option>
                      <option value="crossfade">🔄 Սահուն անցում (Crossfade)</option>
                      <option value="stop">🛑 Դադար (Stop)</option>
                      <option value="talk">💬 Խոսք / Աղոթք (Talk/Pray)</option>
                    </select>
                  </div>
                  <div className="sl-form-group">
                    <label>Տոնայնություն (Target Key)</label>
                    <input type="text" className="sl-input" value={itemForm.target_key} onChange={e => setItemForm({...itemForm, target_key: e.target.value})} placeholder="Օր.՝ G" />
                  </div>
                </>
              )}
              
              <div className="sl-form-group">
                <label>Նշումներ (Notes)</label>
                <textarea className="sl-input" value={itemForm.notes} onChange={e => setItemForm({...itemForm, notes: e.target.value})} rows="3" placeholder="Կարևոր նշումներ..."></textarea>
              </div>

              <div className="sl-modal-actions">
                <button type="button" className="sl-btn sl-btn-secondary" onClick={closeItemEdit}>{t('setlists.cancelBtn')}</button>
                <button type="submit" className="sl-btn sl-btn-primary">{t('setlists.saveBtn')}</button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Setlist Items */}
      <div className="track-list sle-pro-list">
        {items.length === 0 ? (
          <div className="sle-empty-state animate-fade-in">
            <div className="sle-empty-icon">
              <svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M9 18V5l12-2v13"></path>
                <circle cx="6" cy="18" r="3"></circle>
                <circle cx="18" cy="16" r="3"></circle>
              </svg>
            </div>
            <p className="sle-empty-text">{t('setlists.emptySetlist', 'Երգացանկը դատարկ է: Ավելացրեք երգեր փնտրման միջոցով:')}</p>
          </div>
        ) : (
          (() => {
            let songCount = 0;
            return items.map((item, idx) => {
              if (item.item_type === 'section') {
              return (
                <div
                  key={item.id}
                  className={`track-item section-header sle-pro-item ${draggingItemId === item.id ? 'is-dragging' : ''} ${dropTargetItemId === item.id ? 'is-drop-target' : ''}`}
                  draggable={canEdit}
                  onDragStart={() => setDraggingItemId(item.id)}
                  onDragOver={event => { if (canEdit) { event.preventDefault(); setDropTargetItemId(item.id); } }}
                  onDragLeave={() => setDropTargetItemId(null)}
                  onDrop={event => { event.preventDefault(); reorderByItemId(draggingItemId, item.id); setDraggingItemId(null); setDropTargetItemId(null); }}
                  onDragEnd={() => { setDraggingItemId(null); setDropTargetItemId(null); }}
                  style={{ background: 'var(--color-surface)', marginTop: '16px', borderLeft: '4px solid var(--color-primary)' }}
                >
                  {canEdit && <span className="sle-drag-handle" aria-hidden="true">⋮⋮</span>}
                  <div className="track-info" style={{ width: '100%', paddingLeft: '8px' }}>
                    <span className="track-title" style={{ fontSize: '1.2rem', color: 'var(--color-primary)', fontWeight: 'bold' }}>{item.title}</span>
                  </div>
                  {canEdit && (
                    <div className="sl-actions-wrap" onClick={(e) => e.stopPropagation()}>
                      <div className="sl-reorder-group">
                        <button className="sl-reorder-btn" onClick={(e) => moveItem(idx, 'up', e)} disabled={idx === 0} title="Վերև">
                          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="18 15 12 9 6 15"></polyline></svg>
                        </button>
                        <button className="sl-reorder-btn" onClick={(e) => moveItem(idx, 'down', e)} disabled={idx === items.length - 1} title="Ներքև">
                          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>
                        </button>
                      </div>
                      <button className="sl-edit-btn" onClick={(e) => openItemEdit(item, e)} title="Խմբագրել" style={{ background: 'none', border: 'none', color: 'var(--color-text-secondary)', cursor: 'pointer', padding: '4px' }}>
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                      </button>
                      <button 
                        className="sl-delete-btn"
                        onClick={(e) => removeItem(item.id, e)}
                        title={t('setlists.remove')}
                      >
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2">
                          <line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                      </button>
                    </div>
                  )}
                </div>
              );
            }

            songCount++;
            return (
              <React.Fragment key={item.id}>
              <div
                className={`track-item sle-pro-item ${draggingItemId === item.id ? 'is-dragging' : ''} ${dropTargetItemId === item.id ? 'is-drop-target' : ''}`}
                draggable={canEdit}
                onClick={() => {
                  const q = new URLSearchParams();
                  if (id) q.set('setlist_id', String(id));
                  if (item.id) q.set('setlist_item_id', String(item.id));
                  if (item.target_key) q.set('tkey', item.target_key);
                  if (item.capo) {
                    q.set('capo', String(item.capo));
                    q.set('capo_mode', '1');
                  }
                  const qStr = q.toString();
                  navigate(`/song/${item.song_id}${qStr ? '?' + qStr : ''}`);
                }}
                onDragStart={() => setDraggingItemId(item.id)}
                onDragOver={event => { if (canEdit) { event.preventDefault(); setDropTargetItemId(item.id); } }}
                onDragLeave={() => setDropTargetItemId(null)}
                onDrop={event => { event.preventDefault(); reorderByItemId(draggingItemId, item.id); setDraggingItemId(null); setDropTargetItemId(null); }}
                onDragEnd={() => { setDraggingItemId(null); setDropTargetItemId(null); }}
              >
                {canEdit && <span className="sle-drag-handle" aria-hidden="true">⋮⋮</span>}
                <div className="track-number dim">
                  {songCount.toString().padStart(2, '0')}
                </div>

                <div
                  className="track-cover"
                  style={getSongCoverStyle(item.song_id || idx, item.title || item.song_title || item.song_key || '')}
                >
                  {(item.title || item.song_title || '')?.charAt(0)?.toUpperCase()}
                </div>

                <div className="track-info">
                  <span className="track-title">{getLocalizedTitle(item, language)}</span>
                  <span className="track-artist">
                    {item.artist || item.song_artist || t('songs.unknownArtist')}
                    {item.duration ? ` • ⏱ ${item.duration}ր` : ''}
                    {Number.parseInt(item.bpm, 10) > 0 ? ` • 🎵 ${item.bpm} BPM` : ''}
                  </span>
                </div>

                <div className="track-meta">
                  {item.song_key && <span className="track-key-badge">{item.song_key}</span>}
                </div>

                {canEdit && (
                  <div className="sl-actions-wrap" onClick={(e) => e.stopPropagation()}>
                    <div className="sl-reorder-group">
                      <button className="sl-reorder-btn" onClick={(e) => moveItem(idx, 'up', e)} disabled={idx === 0} title="Վերև">
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="18 15 12 9 6 15"></polyline></svg>
                      </button>
                      <button className="sl-reorder-btn" onClick={(e) => moveItem(idx, 'down', e)} disabled={idx === items.length - 1} title="Ներքև">
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>
                      </button>
                    </div>
                    <button className="sl-edit-btn" onClick={(e) => openItemEdit(item, e)} title="Խմբագրել" style={{ background: 'none', border: 'none', color: 'var(--color-text-secondary)', cursor: 'pointer', padding: '4px' }}>
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                    </button>
                    <button 
                      className="sl-delete-btn"
                      onClick={(e) => removeItem(item.id, e)}
                      title={t('setlists.remove')}
                    >
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2">
                        <line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>
                      </svg>
                    </button>
                  </div>
                )}
              </div>
              
              {item.transition_type && idx < items.length - 1 && (
                <div style={{ textAlign: 'center', margin: '4px 0 16px 0', color: 'var(--color-text-secondary)', fontSize: '0.85rem', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '6px' }}>
                  {item.transition_type === 'crossfade' ? '🔄 Սահուն անցում' : item.transition_type === 'stop' ? '🛑 Դադար' : '💬 Խոսք / Աղոթք'}
                </div>
              )}
              </React.Fragment>
            );
          });
        })()
      )}
      </div>

      {/* Edit Settings Modal */}
      {isEditingSettings && createPortal(
        <div className="sl-modal-overlay" onClick={closeEditModal}>
          <div className="sl-modal" onClick={e => e.stopPropagation()}>
            <div className="sl-modal-header">
              <h2>{t('setlists.editSetlist')}</h2>
              <button type="button" className="sl-modal-close" onClick={closeEditModal} aria-label={t('setlists.cancelBtn')}>✕</button>
            </div>
            
            <form onSubmit={handleEditSubmit}>
              <div className="sl-form-group">
                <label>{t('setlists.nameField')}</label>
                <input 
                  type="text" 
                  className="sl-input" 
                  value={editName} 
                  onChange={e => setEditName(e.target.value)} 
                  required 
                />
              </div>

              <div className="sl-form-group">
                <div className="sl-app-date-label-row">
                  <label>{t('setlists.dateField')}</label>
                  <div className="sl-app-quick-date-group">
                    <button
                      type="button"
                      className="sl-app-quick-date-btn"
                      onClick={() => {
                        setEditIsDateRange(false);
                        setEditDate(getNextSundayDate());
                        setEditDateEnd('');
                      }}
                    >
                      {language === 'am' ? 'Հաջորդ կիրակին' : language === 'ru' ? 'След. вск' : 'Next Sun'}
                    </button>
                    <button
                      type="button"
                      className="sl-app-quick-date-btn"
                      onClick={() => {
                        const { start, end } = getNextWeekendDates();
                        setEditIsDateRange(true);
                        setEditDate(start);
                        setEditDateEnd(end);
                      }}
                    >
                      {language === 'am' ? 'Շաբաթ–Կիրակի' : language === 'ru' ? 'Сб–Вс' : 'Sat–Sun'}
                    </button>
                  </div>
                </div>

                <div className="sl-native-date-mode-toggle" role="tablist" aria-label="Date mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!editIsDateRange}
                    className={`sl-native-date-mode-btn ${!editIsDateRange ? 'active' : ''}`}
                    onClick={() => {
                      setEditIsDateRange(false);
                      setEditDateEnd('');
                    }}
                  >
                    {language === 'am' ? '1 օր' : language === 'ru' ? '1 день' : '1 day'}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={editIsDateRange}
                    className={`sl-native-date-mode-btn ${editIsDateRange ? 'active' : ''}`}
                    onClick={() => {
                      setEditIsDateRange(true);
                      if (editDate && (!editDateEnd || editDateEnd <= editDate)) {
                        setEditDateEnd(addDaysToIsoDate(editDate, 1));
                      }
                    }}
                  >
                    {language === 'am' ? '2 օր (միջակայք)' : language === 'ru' ? '2 дня (диапазон)' : '2 days (range)'}
                  </button>
                </div>

                {editIsDateRange ? (
                  <>
                    <div className="sl-native-date-range-grid">
                      <div className="sl-native-date-col">
                        <span className="sl-native-date-sublabel">
                          {language === 'am' ? '1-ին օր' : language === 'ru' ? '1-й день' : 'Start day'}
                        </span>
                        <input
                          type="date"
                          className="sl-input"
                          value={editDate}
                          onChange={e => {
                            const val = e.target.value;
                            setEditDate(val);
                            if (val && (!editDateEnd || editDateEnd <= val)) {
                              setEditDateEnd(addDaysToIsoDate(val, 1));
                            }
                          }}
                        />
                      </div>
                      <div className="sl-native-date-col">
                        <span className="sl-native-date-sublabel">
                          {language === 'am' ? '2-րդ օր' : language === 'ru' ? '2-й день' : 'End day'}
                        </span>
                        <input
                          type="date"
                          className="sl-input"
                          value={editDateEnd}
                          min={editDate || undefined}
                          onChange={e => setEditDateEnd(e.target.value)}
                        />
                      </div>
                    </div>
                    {editDate && editDateEnd && editDateEnd !== editDate && (
                      <div className="sl-native-date-preview">
                        <span>📅</span>
                        <span>{formatSetlistDate(editDate, editDateEnd)}</span>
                      </div>
                    )}
                  </>
                ) : (
                  <input 
                    type="date" 
                    className="sl-input" 
                    value={editDate} 
                    onChange={e => setEditDate(e.target.value)} 
                  />
                )}
              </div>

              <div className="sl-form-group">
                <label>{t('setlists.descField')}</label>
                <textarea 
                  className="sl-input" 
                  value={editDesc} 
                  onChange={e => setEditDesc(e.target.value)} 
                  rows={2}
                  style={{ resize: 'vertical' }}
                ></textarea>
              </div>

              <div className="sl-modal-actions">
                <div className="sl-modal-actions-main">
                  <button type="button" className="btn btn-ghost" onClick={closeEditModal}>
                    {t('setlists.cancelBtn')}
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={editSaving}>
                    {editSaving ? t('setlists.savingBtn', 'Պահպանվում է...') : t('setlists.saveBtn')}
                  </button>
                </div>
                {canDelete && (
                  <button type="button" className="sl-modal-delete-btn" onClick={handleDeleteSetlist}>
                    🗑️ {t('setlists.deleteBtn', 'Ջնջել երգացանկը')}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Team Modal */}
      {isTeamModalOpen && createPortal(
        <div className="sl-modal-overlay" onClick={() => setIsTeamModalOpen(false)}>
          <div className="sl-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '520px' }}>
            <div className="sl-modal-header">
              <h3 className="sl-modal-title" style={{ margin: 0, fontSize: '1.25rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                👥 Երգացանկի Թիմ
              </h3>
              <button type="button" className="sl-modal-close" onClick={() => setIsTeamModalOpen(false)}>
                ✕
              </button>
            </div>
            
            <div style={{ padding: '4px 0 16px 0', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {canEdit && (
                <div>
                  <form onSubmit={handleUserSearch} style={{ display: 'flex', gap: '8px' }}>
                    <input 
                      type="text" 
                      className="sl-input" 
                      value={userSearchQuery} 
                      onChange={e => setUserSearchQuery(e.target.value)} 
                      placeholder="Որոնել օգտատեր (անուն կամ @username)..." 
                    />
                    <button type="submit" className="sl-btn sl-btn-primary" style={{ padding: '0 16px', whiteSpace: 'nowrap' }}>
                      Որոնել
                    </button>
                  </form>

                  {userSearchResults.length > 0 && (
                    <div style={{ background: 'rgba(255, 255, 255, 0.05)', border: '1px solid rgba(255, 255, 255, 0.1)', borderRadius: '12px', marginTop: '10px', maxHeight: '180px', overflowY: 'auto' }}>
                      {userSearchResults.map(u => {
                        const uid = Number(u.id || u.user_id || 0);
                        const isAdded = team.some(t => Number(t.user_id) === uid);
                        return (
                          <div key={uid} style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255, 255, 255, 0.05)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                              <div className="sl-team-avatar">
                                {(u.name || u.username || '?').charAt(0).toUpperCase()}
                              </div>
                              <span style={{ fontWeight: 600, fontSize: '0.92rem' }}>{u.name || u.username}</span>
                            </div>
                            {isAdded ? (
                              <span style={{ fontSize: '0.8rem', color: '#2ecc71', fontWeight: 600 }}>✓ Ավելացված է</span>
                            ) : (
                              <button type="button" className="sl-btn sl-btn-secondary" style={{ padding: '6px 12px', fontSize: '0.82rem' }} onClick={() => addTeamMember(u)}>
                                + Ավելացնել
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Friends Quick Add */}
                  {friendsList.length > 0 && !userSearchQuery && (
                    <div style={{ marginTop: '12px' }}>
                      <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--color-text-tertiary)', marginBottom: '6px' }}>
                        Ընկերներ (Արագ ավելացում)
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', maxHeight: '100px', overflowY: 'auto' }}>
                        {friendsList
                          .filter(f => !team.some(t => Number(t.user_id) === Number(f.friend_id || f.id)))
                          .slice(0, 10)
                          .map(f => {
                            const fid = Number(f.friend_id || f.id);
                            return (
                              <button
                                key={fid}
                                type="button"
                                className="sl-btn sl-btn-secondary"
                                style={{ padding: '4px 10px', fontSize: '0.78rem', borderRadius: '8px' }}
                                onClick={() => addTeamMember(f)}
                              >
                                + {f.name || f.username}
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}
                </div>
              )}
              
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h4 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                    Ներկայիս Թիմը ({team.length})
                  </h4>
                </div>

                {team.length === 0 ? (
                  <div style={{ color: 'var(--color-text-tertiary)', fontSize: '0.9rem', textAlign: 'center', padding: '24px 0', background: 'rgba(255, 255, 255, 0.02)', borderRadius: '12px', border: '1px dashed rgba(255, 255, 255, 0.08)' }}>
                    Դեռ թիմի անդամներ չկան: {canEdit ? 'Որոնեք և ավելացրեք մասնակիցներին:' : ''}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '280px', overflowY: 'auto' }}>
                    {team.map(t => {
                      const uid = Number(t.user_id);
                      return (
                        <div key={uid} className="sl-team-member-item">
                          <div className="sl-team-avatar">
                            {(t.user_name || '?').charAt(0).toUpperCase()}
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: '0.92rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {t.user_name}
                            </div>
                          </div>

                          {canEdit ? (
                            <>
                              <select 
                                className="sl-input" 
                                value={t.role_name || 'Վոկալ'} 
                                onChange={e => updateTeamRole(uid, e.target.value)} 
                                style={{ width: '140px', padding: '6px 10px', fontSize: '0.84rem', borderRadius: '8px' }}
                              >
                                {t.role_name && !TEAM_ROLES.includes(t.role_name) && (
                                  <option value={t.role_name}>{t.role_name}</option>
                                )}
                                {TEAM_ROLES.map(role => (
                                  <option key={role} value={role}>{role}</option>
                                ))}
                              </select>
                              <button 
                                type="button" 
                                onClick={() => removeTeamMember(uid)} 
                                style={{ background: 'rgba(239, 68, 68, 0.1)', border: 'none', color: '#f87171', width: '32px', height: '32px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', transition: 'background 0.15s' }}
                                title="Հեռացնել"
                              >
                                ✕
                              </button>
                            </>
                          ) : (
                            <span className="sl-team-role-badge">
                              {t.role_name || 'Անդամ'}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {teamChatId && (
                  <div style={{
                    marginTop: '14px',
                    padding: '12px 14px',
                    background: 'rgba(99, 102, 241, 0.08)',
                    border: '1px solid rgba(99, 102, 241, 0.25)',
                    borderRadius: '12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <span style={{ fontSize: '1.3rem' }}>💬</span>
                      <div>
                        <div style={{ color: '#fff', fontSize: '0.92rem', fontWeight: 600 }}>Թիմային Չաթ</div>
                        <div style={{ color: 'var(--color-text-secondary)', fontSize: '0.78rem' }}>Խմբային քննարկում թիմի հետ</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="sl-btn sl-btn-secondary"
                      style={{ fontSize: '0.82rem', padding: '6px 14px', color: '#818cf8', borderColor: 'rgba(129, 140, 248, 0.4)' }}
                      onClick={() => {
                        setIsTeamModalOpen(false);
                        navigate(`/chat/${teamChatId}`);
                      }}
                    >
                      Բացել չաթը ➔
                    </button>
                  </div>
                )}

                <div style={{ fontSize: '0.8rem', color: 'var(--color-text-tertiary)', marginTop: '12px', lineHeight: 1.4 }}>
                  💡 Թիմի համար ավտոմատ ստեղծվում է խմբային չաթ, որտեղ բոլոր անդամները կստանան երգացանկը:
                </div>
              </div>
            </div>
            
            <div className="sl-modal-actions" style={{ marginTop: '16px' }}>
              {canEdit ? (
                <div style={{ display: 'flex', gap: '10px', width: '100%', justifyContent: 'flex-end' }}>
                  <button type="button" className="sl-btn sl-btn-secondary" onClick={() => setIsTeamModalOpen(false)}>
                    Չեղարկել
                  </button>
                  <button type="button" className="sl-btn sl-btn-primary" disabled={teamSaving} onClick={handleSaveTeam}>
                    {teamSaving ? 'Պահպանվում է...' : 'Պահպանել թիմը'}
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', width: '100%', justifyContent: 'flex-end' }}>
                  <button type="button" className="sl-btn sl-btn-secondary" onClick={() => setIsTeamModalOpen(false)}>
                    Փակել
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {isShareModalOpen && createPortal(
        <div className="sl-modal-overlay" onClick={() => setIsShareModalOpen(false)}>
          <style>{`
            .share-chat-list {
              display: flex;
              flex-direction: column;
              gap: 8px;
              margin-top: 10px;
            }
            .share-chat-item {
              display: flex;
              align-items: center;
              gap: 12px;
              padding: 10px;
              border-radius: 12px;
              background: rgba(255,255,255,0.05);
              cursor: pointer;
            }
            .share-chat-avatar {
              width: 40px; height: 40px;
              border-radius: 50%;
              background: rgba(255,255,255,0.1);
              display: flex;
              align-items: center;
              justify-content: center;
              font-weight: 600;
              color: #fff;
            }
            .share-chat-name {
              font-weight: 600;
              color: #fff;
            }
          `}</style>
          <div className="sl-modal" onClick={e => e.stopPropagation()}>
            <div className="sl-modal-header">
              <h2>{t('setlists.share', 'Կիսվել երգացանկով')}</h2>
              <button type="button" className="sl-modal-close" onClick={() => setIsShareModalOpen(false)} aria-label="Close">✕</button>
            </div>
            
            <div style={{ marginTop: '8px', marginBottom: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-muted)' }}>Ուղարկել ծրագրում (Չաթով)</span>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', cursor: 'pointer', color: 'var(--text-muted)' }}>
                <input 
                  type="checkbox" 
                  checked={shareAsEditable} 
                  onChange={e => setShareAsEditable(e.target.checked)} 
                />
                Թույլատրել խմբագրել
              </label>
            </div>
            
            <div className="share-chat-list" style={{ maxHeight: '300px', overflowY: 'auto' }}>
              {shareLoading ? (
                <div style={{ textAlign: 'center', padding: '20px' }}>Loading...</div>
              ) : shareChats.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>{t('chat.emptySubtitle', 'Չաթեր չկան')}</div>
              ) : (
                shareChats.map(chat => (
                  <div key={chat.id} className="share-chat-item" onClick={() => handleShareToChat(chat.id)}>
                    <div className="share-chat-avatar">
                      {chat.type === 'group' ? '👥' : (chat.participant_names ? chat.participant_names.charAt(0).toUpperCase() : '👤')}
                    </div>
                    <div className="share-chat-name">
                      {chat.type === 'group' ? chat.name : chat.participant_names}
                    </div>
                  </div>
                ))
              )}
            </div>

            {sharedUsers && sharedUsers.length > 0 && (
              <div style={{ marginTop: '20px', paddingTop: '20px', borderTop: '1px solid rgba(255,255,255,0.1)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <h3 style={{ fontSize: '15px', fontWeight: '600', color: '#fff', margin: 0 }}>
                    Համատեղ օգտագործողներ
                  </h3>
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    {sharedUsers.filter(u => u.status === 'active').length} մասնակից
                  </span>
                </div>
                <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '12px', lineHeight: '1.4' }}>
                  {isOwner
                    ? 'Հղումով միացած օգտատերերը լռելյայն դիտող են։ Սեղմեք կոճակը՝ խմբագրելու իրավունք տալու համար։'
                    : 'Երգացանկի համատեղ օգտագործողներ'}
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '180px', overflowY: 'auto' }}>
                  {sharedUsers.filter(u => u.status === 'active').map(sUser => (
                    <div key={sUser.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', background: 'rgba(255,255,255,0.05)', borderRadius: '8px', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                        <div style={{ width: '28px', height: '28px', borderRadius: '50%', background: 'rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px', fontWeight: 'bold', flexShrink: 0 }}>
                          {sUser.grantee_name ? sUser.grantee_name.charAt(0).toUpperCase() : '👤'}
                        </div>
                        <div style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          <div style={{ fontSize: '13px', color: '#fff', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {sUser.grantee_name || sUser.email}
                          </div>
                          {sUser.grantee_name && sUser.email && (
                            <div style={{ fontSize: '11px', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {sUser.email}
                            </div>
                          )}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                        {isOwner ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleToggleUserPermission(sUser.grantee_user_id, sUser.can_edit, sUser.id)}
                              style={{
                                cursor: 'pointer',
                                border: sUser.can_edit ? '1px solid rgba(46,204,113,0.4)' : '1px solid rgba(255,255,255,0.2)',
                                background: sUser.can_edit ? 'rgba(46,204,113,0.2)' : 'rgba(255,255,255,0.08)',
                                color: sUser.can_edit ? '#2ecc71' : 'var(--text-muted)',
                                borderRadius: '6px',
                                padding: '4px 10px',
                                fontSize: '12px',
                                fontWeight: '600',
                                transition: 'all 0.2s ease'
                              }}
                              title={sUser.can_edit ? 'Սեղմեք՝ դարձնելու դիտող' : 'Սեղմեք՝ թույլատրելու խմբագրել'}
                            >
                              {sUser.can_edit ? '✓ Խմբագրող' : '👁 Դիտող'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRevokeUserAccess(sUser.id, sUser.grantee_user_id, sUser.grantee_name || sUser.email)}
                              style={{
                                cursor: 'pointer',
                                border: '1px solid rgba(255, 71, 87, 0.35)',
                                background: 'rgba(255, 71, 87, 0.12)',
                                color: '#ff4757',
                                fontSize: '11px',
                                fontWeight: '600',
                                padding: '4px 8px',
                                borderRadius: '6px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}
                              title="Հեռացնել համատեղ օգտագործողին"
                            >
                              🗑 {t('common.remove', 'Հեռացնել')}
                            </button>
                          </>
                        ) : (
                          <span style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '4px', background: sUser.can_edit ? 'rgba(46,204,113,0.2)' : 'rgba(255,255,255,0.1)', color: sUser.can_edit ? '#2ecc71' : 'var(--text-muted)' }}>
                            {sUser.can_edit ? 'Խմբագրող' : 'Դիտող'}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                  {sharedUsers.filter(u => u.status === 'active').length === 0 && (
                    <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Դեռ ոչ ոք չի միացել</div>
                  )}
                </div>
              </div>
            )}

            <div style={{ marginTop: '20px', paddingTop: '20px', borderTop: '1px solid rgba(255,255,255,0.1)' }}>
              <h3 style={{ fontSize: '15px', fontWeight: '600', marginBottom: '8px', color: '#fff' }}>Հանրային հղում</h3>
              <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '16px', lineHeight: '1.4' }}>
                Այս հղումով ցանկացած մարդ կկարողանա տեսնել այս երգացանկը, անգամ եթե գրանցված չէ ծրագրում:
              </p>
              {publicShareUrl ? (
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <input 
                    type="text" 
                    readOnly 
                    value={window.location.origin + publicShareUrl} 
                    style={{ flex: 1, padding: '10px 12px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(0,0,0,0.2)', color: '#fff', fontSize: '13px', outline: 'none' }}
                    onClick={(e) => e.target.select()}
                  />
                  <button type="button" className="sle-btn sle-btn-primary" onClick={handleCopyPublicLink} style={{ padding: '10px 16px', borderRadius: '8px', height: '40px' }}>
                    Պատճենել
                  </button>
                </div>
              ) : (
                <button type="button" className="sle-btn sle-btn-primary" onClick={handleGeneratePublicLink} disabled={generatingLink} style={{ width: '100%', padding: '10px', borderRadius: '8px', justifyContent: 'center', height: '40px' }}>
                  {generatingLink ? 'Ստեղծվում է...' : 'Ստեղծել հանրային հղում'}
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      <PrintStudio
        isOpen={isPrintOpen}
        onClose={() => setIsPrintOpen(false)}
        documents={printDocuments}
        documentTitle={setlistData.name}
        defaultShowChords
      />

      {isQuickDrawerOpen && createPortal(
        <div className="quick-song-drawer-backdrop" onMouseDown={() => setIsQuickDrawerOpen(false)}>
          <aside className="quick-song-drawer" onMouseDown={event => event.stopPropagation()} aria-label="Արագ երգ ավելացնել">
            <header>
              <div>
                <span>QUICK SONG DRAWER</span>
                <h2>Արագ ավելացում</h2>
              </div>
              <button type="button" onClick={() => setIsQuickDrawerOpen(false)} aria-label="Փակել">×</button>
            </header>
            <div className="quick-song-search">
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input
                value={quickQuery}
                onChange={event => {
                  setQuickQuery(event.target.value);
                  if (!event.target.value.trim()) {
                    setQuickResults([]);
                    setQuickLoading(false);
                  }
                }}
                placeholder="Որոնել երգ..."
                autoFocus
              />
            </div>
            <div className="quick-song-results">
              {quickLoading ? (
                <div className="quick-song-empty">Որոնվում է...</div>
              ) : quickResults.length ? (
                quickResults.map(song => (
                  <button
                    type="button"
                    key={song.id}
                    className="quick-song-result"
                    onClick={() => addSong(song.id)}
                  >
                    <span className="quick-song-check">+</span>
                    <span className="quick-song-copy">
                      <strong>{getLocalizedTitle(song, language)}</strong>
                      <small>{song.artist || t('songs.unknownArtist')}</small>
                    </span>
                    <span className="quick-song-meta">
                      {song.song_key ? <b>{song.song_key}</b> : null}
                      {Number(song.bpm) > 0 ? <small>{song.bpm} BPM</small> : null}
                    </span>
                  </button>
                ))
              ) : (
                <div className="quick-song-empty">{quickQuery.trim() ? 'Արդյունք չկա' : 'Սկսեք որոնել երգը'}</div>
              )}
            </div>
          </aside>
        </div>,
        document.body
      )}

      {/* Co-Users & Saves Modal */}
      {isSavesModalOpen && createPortal(
        <div className="sl-modal-overlay" onClick={() => setIsSavesModalOpen(false)}>
          <div className="sl-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '520px' }}>
            <div className="sl-modal-header">
              <h3 className="sl-modal-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span>🤝</span>
                <span>{t('setlists.coUsersModalTitle', 'Համատեղ օգտագործողներ')}</span>
              </h3>
              <button className="sl-modal-close" onClick={() => setIsSavesModalOpen(false)}>
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            </div>

            <div style={{ padding: '16px' }}>
              <div style={{ marginBottom: '16px', fontSize: '13px', color: 'var(--color-text-secondary)' }}>
                {t('setlists.coUsersModalSubtitle', 'Այս օգտատերերը միացել են կամ պահպանել են այս երգացանկը։ Դուք կարող եք տալ խմբագրման իրավունք կամ հեռացնել նրանց։')}
              </div>

              {(!allCoUsers || allCoUsers.length === 0) ? (
                <div style={{ textAlign: 'center', padding: '32px 16px', color: 'var(--color-text-tertiary)' }}>
                  <div style={{ fontSize: '32px', marginBottom: '8px' }}>👥</div>
                  <div>{t('setlists.coUsersEmpty', 'Դեռ ոչ մի համատեղ օգտագործող չկա։')}</div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '380px', overflowY: 'auto' }}>
                  {allCoUsers.map((coUser, idx) => {
                    const initials = (coUser.user_name || 'U').charAt(0).toUpperCase();
                    return (
                      <div
                        key={coUser.id || coUser.user_id || idx}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '12px',
                          padding: '10px 14px',
                          borderRadius: '12px',
                          background: 'var(--color-surface)',
                          border: '1px solid var(--color-surface-hover)'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                          <div style={{
                            width: '36px',
                            height: '36px',
                            borderRadius: '50%',
                            background: 'linear-gradient(135deg, #00d4ff, #0072ff)',
                            color: '#fff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 700,
                            fontSize: '14px',
                            flexShrink: 0
                          }}>
                            {initials}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: '14px', color: 'var(--color-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {coUser.user_name}
                            </div>
                            {coUser.user_email && (
                              <div style={{ fontSize: '12px', color: 'var(--color-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {coUser.user_email}
                              </div>
                            )}
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                          {isOwner ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleUserPermission(coUser.user_id, coUser.can_edit, coUser.id)}
                                style={{
                                  cursor: 'pointer',
                                  border: coUser.can_edit ? '1px solid rgba(46,204,113,0.4)' : '1px solid rgba(255,255,255,0.2)',
                                  background: coUser.can_edit ? 'rgba(46,204,113,0.2)' : 'rgba(255,255,255,0.08)',
                                  color: coUser.can_edit ? '#2ecc71' : 'var(--text-muted)',
                                  borderRadius: '6px',
                                  padding: '4px 10px',
                                  fontSize: '12px',
                                  fontWeight: '600',
                                  transition: 'all 0.2s ease'
                                }}
                                title={coUser.can_edit ? 'Սեղմեք՝ դարձնելու դիտող' : 'Սեղմեք՝ թույլատրելու խմբագրել'}
                              >
                                {coUser.can_edit ? '✓ Խմբագրող' : '👁 Դիտող'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRevokeUserAccess(coUser.id, coUser.user_id, coUser.user_name || coUser.user_email, coUser.save_id)}
                                style={{
                                  cursor: 'pointer',
                                  border: '1px solid rgba(255, 71, 87, 0.35)',
                                  background: 'rgba(255, 71, 87, 0.12)',
                                  color: '#ff4757',
                                  fontSize: '12px',
                                  fontWeight: '600',
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  transition: 'all 0.2s ease'
                                }}
                                title="Հեռացնել համատեղ օգտագործողների ցանկից"
                              >
                                🗑 {t('common.remove', 'Հեռացնել')}
                              </button>
                            </>
                          ) : (
                            <span style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '4px', background: coUser.can_edit ? 'rgba(46,204,113,0.2)' : 'rgba(255,255,255,0.1)', color: coUser.can_edit ? '#2ecc71' : 'var(--text-muted)' }}>
                              {coUser.can_edit ? 'Խմբագրող' : 'Դիտող'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="sl-modal-actions" style={{ justifyContent: 'flex-end', padding: '12px 16px' }}>
              <button
                type="button"
                className="sl-btn sl-btn-secondary"
                onClick={() => setIsSavesModalOpen(false)}
              >
                {t('common.close', 'Փակել')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

    </div>
  );
}
