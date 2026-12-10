import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { Capacitor } from '@capacitor/core';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { getLocalizedTitle } from '../utils/titleParser';
import { getSongCoverStyle } from '../utils/songCover';
import { usePageReady } from '../hooks/usePageReady';
import { renderWithChords } from '../utils/chordTransposer';
import PrintStudio from '../components/PrintStudio';
import { nativeShare, triggerHaptic } from '../utils/nativeFeatures';
import { useIsNativeApp } from '../hooks/useIsPWA';
import { SetlistEditorSkeleton } from '../components/NativeSkeletons';
import {
  addDaysToIsoDate,
  formatSetlistDate,
  getNextSundayDate,
  getNextWeekendDates,
} from '../utils/setlistDate';
import './Setlists.css';
import './SongsApp.css';
import './SetlistEditorApp.css';

const SECTION_PRESETS = [
  '🌟 Սկիզբ / Ողջույն',
  '🎸 Երկրպագություն',
  '📖 Քարոզ',
  '🙏 Աղոթք',
  '🍞 Հաղորդություն',
  '✨ Ավարտ / Օրհնություն'
];

const STANDARD_KEYS = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];

const TEAM_ROLES = [
  'Առաջնորդ',
  'Վոկալ',
  'Դաշնամուր',
  'Սինթեզատոր',
  'Ակուստիկ կիթառ',
  'Էլեկտրական կիթառ',
  'Բաս կիթառ',
  'Հարվածայիններ',
  'Պերկուսիա',
  'Ջութակ',
  'Թավջութակ',
  'Սաքսոֆոն',
  'Ֆլեյտա',
  'Շեփոր',
  'Կլարնետ',
  'Դուդուկ',
  'Քանոն',
  'Ակորդեոն',
  'Ձայնային օպերատոր',
  'Պրոյեկցիա / Մեդիա'
];

const KEY_SEMITONES = {
  'C': 0, 'C#': 1, 'Db': 1, 'D': 2, 'D#': 3, 'Eb': 3, 'E': 4,
  'F': 5, 'F#': 6, 'Gb': 6, 'G': 7, 'G#': 8, 'Ab': 8, 'A': 9, 'A#': 10, 'Bb': 10, 'B': 11
};

const SEMITONE_NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const getKeyTransitionInfo = (k1, k2) => {
  if (!k1 || !k2) return null;
  const root1 = String(k1).trim().replace(/m$/, '');
  const root2 = String(k2).trim().replace(/m$/, '');
  const semi1 = KEY_SEMITONES[root1];
  const semi2 = KEY_SEMITONES[root2];
  if (semi1 === undefined || semi2 === undefined) return null;

  const diff = (semi2 - semi1 + 12) % 12;
  const pivotChord = `${SEMITONE_NOTES[(semi2 + 7) % 12]}7`;
  if (diff === 0) {
    return { label: `${k1} ➔ ${k2} (Նույն տոն.)`, isSmooth: true };
  }
  if (diff === 7) {
    return { label: `${k1} ➔ ${pivotChord} ➔ ${k2} (+5th)`, isSmooth: true };
  }
  if (diff === 5) {
    return { label: `${k1} ➔ ${pivotChord} ➔ ${k2} (+4th)`, isSmooth: true };
  }
  if (diff === 2) {
    return { label: `${k1} ➔ ${pivotChord} ➔ ${k2} (+1 Տոն)`, isSmooth: true };
  }
  if (diff === 1) {
    return { label: `${k1} ➔ ${pivotChord} ➔ ${k2} (+½ Տոն)`, isSmooth: true };
  }
  return { label: `${k1} ➔ ${pivotChord} ➔ ${k2} (${diff > 6 ? diff - 12 : '+' + diff} կտ)`, isSmooth: false };
};

export default function SetlistEditorApp() {
  const { t, language } = useLanguage();
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, loading: authLoading } = useAuth();
  const isNativeApp = useIsNativeApp();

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

  const updateCachedItems = useCallback((updatedItems) => {
    try {
      const raw = localStorage.getItem(`wp_setlist_cache_${id}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        parsed.items = updatedItems;
        localStorage.setItem(`wp_setlist_cache_${id}`, JSON.stringify(parsed));
      }
    } catch {}
  }, [id]);

  // Quick Song Drawer
  const [isQuickDrawerOpen, setIsQuickDrawerOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [quickResults, setQuickResults] = useState([]);
  const [quickLoading, setQuickLoading] = useState(false);
  const [addedIds, setAddedIds] = useState({});
  const [activeKeyPickerItemId, setActiveKeyPickerItemId] = useState(null);
  const quickSearchTimerRef = useRef(null);

  // In-App Add Section Modal
  const [isAddSectionOpen, setIsAddSectionOpen] = useState(false);
  const [sectionTitle, setSectionTitle] = useState('');
  const [sectionSaving, setSectionSaving] = useState(false);

  // Share Modal
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [shareAsEditable, setShareAsEditable] = useState(false);
  const [shareMessage, setShareMessage] = useState('');
  const [sharedUsers, setSharedUsers] = useState([]);
  const [shareChats, setShareChats] = useState([]);
  const [shareFriends, setShareFriends] = useState([]);
  const [shareServerUsers, setShareServerUsers] = useState([]);
  const [shareSearchQuery, setShareSearchQuery] = useState('');
  const [shareLoading, setShareLoading] = useState(false);
  const [sharingChatId, setSharingChatId] = useState(null);
  const [publicShareUrl, setPublicShareUrl] = useState(null);
  const [generatingLink, setGeneratingLink] = useState(false);
  const [copySuccess, setCopySuccess] = useState(false);

  // Team Modal
  const [isTeamModalOpen, setIsTeamModalOpen] = useState(false);
  const [team, setTeam] = useState([]);
  const [teamChatId, setTeamChatId] = useState(null);
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [userSearchResults, setUserSearchResults] = useState([]);
  const [friendsList, setFriendsList] = useState([]);
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [userSearching, setUserSearching] = useState(false);
  const [customRoleIds, setCustomRoleIds] = useState(new Set());
  const [teamSaving, setTeamSaving] = useState(false);
  const [isSavesModalOpen, setIsSavesModalOpen] = useState(false);

  // Edit Setlist Settings
  const [isEditingSettings, setIsEditingSettings] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editDateEnd, setEditDateEnd] = useState('');
  const [editIsDateRange, setEditIsDateRange] = useState(false);
  const [editDesc, setEditDesc] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  // Item Edit Modal (song / section)
  const [editingItem, setEditingItem] = useState(null);
  const [itemForm, setItemForm] = useState({
    title: '',
    duration: '',
    bpm: '',
    capo: '',
    target_key: '',
    notes: '',
    transition_type: ''
  });

  // Print Studio
  const [isPrintOpen, setIsPrintOpen] = useState(false);

  // Drag & drop reorder (desktop HTML5 + mobile Touch)
  const [draggingItemId, setDraggingItemId] = useState(null);
  const [dropTargetItemId, setDropTargetItemId] = useState(null);
  const [touchDraggingId, setTouchDraggingId] = useState(null);
  const [touchDropTargetId, setTouchDropTargetId] = useState(null);
  const [isReorderMode, setIsReorderMode] = useState(false);
  const touchDragStateRef = useRef({
    activeId: null,
    startY: 0,
    currentY: 0,
    currentX: 0,
    currentTargetId: null,
    didMove: false,
  });
  const activeTouchListenersRef = useRef(null);
  const dragCooldownRef = useRef(0);
  const autoScrollFrameRef = useRef(null);
  const draggedCardElementRef = useRef(null);
  const longPressTimerRef = useRef(null);
  const touchStartPosRef = useRef({ x: 0, y: 0, itemId: null });

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.body.classList.toggle('is-reorder-active', isReorderMode);
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.body.classList.remove('is-reorder-active');
      }
    };
  }, [isReorderMode]);

  // Batch song add in quick drawer
  const [selectedSongIds, setSelectedSongIds] = useState(new Set());
  const [isBatchAdding, setIsBatchAdding] = useState(false);

  // Online / Offline & Toast
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [toastNotice, setToastNotice] = useState(null);
  const toastTimerRef = useRef(null);

  const showToast = (msg) => {
    setToastNotice(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastNotice(null), 3000);
  };

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const [isSavingToAccount, setIsSavingToAccount] = useState(false);
  const isOwner = setlistData?.access_role === 'owner' || (user && setlistData?.user_id && Number(user.id) === Number(setlistData.user_id));
  const canEdit = setlistData?.can_edit === true || Number(setlistData?.can_edit) === 1;
  const canDelete = isOwner;
  const isEditRoute = location.pathname.endsWith('/edit');

  const allCoUsers = useMemo(() => {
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

  const songItems = useMemo(() => items.filter(i => i.item_type !== 'section'), [items]);
  
  // Smart duration estimation
  const durationStats = useMemo(() => {
    const songs = items.filter(i => i.item_type !== 'section');
    if (!songs.length) return { total: 0, isEstimate: false, missingCount: 0 };

    let known = 0;
    let missingCount = 0;
    for (const s of songs) {
      const d = parseInt(s.duration, 10);
      if (d > 0) {
        known += d;
      } else {
        missingCount++;
      }
    }
    for (const s of items) {
      if (s.item_type === 'section') {
        const d = parseInt(s.duration, 10);
        if (d > 0) known += d;
      }
    }

    const totalEst = known + (missingCount * 4.5);
    return {
      total: Math.round(totalEst),
      isEstimate: missingCount > 0,
      missingCount
    };
  }, [items]);

  // Fetch setlist data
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
        if (data.team) setTeam(data.team);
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
    if (authLoading) return;
    fetchSetlist();
  }, [id, authLoading]);

  useEffect(() => {
    let lastSync = 0;
    const handleSync = () => {
      const now = Date.now();
      if (now - lastSync < 2500) return; // Debounce 2.5s
      lastSync = now;
      fetchSetlist();
    };
    const handleNativeRefresh = (event) => {
      const path = event?.detail?.pathname;
      if (!path || path.startsWith('/setlists/')) {
        lastSync = Date.now();
        fetchSetlist();
      }
    };
    window.addEventListener('focus', handleSync);
    window.addEventListener('worship:setlists-changed', handleSync);
    window.addEventListener('wp-native-refresh', handleNativeRefresh);
    const handleVis = () => {
      if (document.visibilityState === 'visible') handleSync();
    };
    document.addEventListener('visibilitychange', handleVis);
    return () => {
      window.removeEventListener('focus', handleSync);
      window.removeEventListener('worship:setlists-changed', handleSync);
      window.removeEventListener('wp-native-refresh', handleNativeRefresh);
      document.removeEventListener('visibilitychange', handleVis);
    };
  }, [id]);

  // Handle /edit route
  useEffect(() => {
    if (!isEditRoute) return;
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

  // Hide MobileNav & lock body scroll whenever ANY modal or drawer is open
  const isAnyModalOpen = Boolean(
    isQuickDrawerOpen ||
    isAddSectionOpen ||
    isTeamModalOpen ||
    isShareModalOpen ||
    isSavesModalOpen ||
    editingItem ||
    isEditingSettings ||
    isPrintOpen
  );

  useEffect(() => {
    if (isAnyModalOpen) {
      document.body.classList.add('sl-modal-open');
      document.body.style.overflow = 'hidden';
    } else {
      document.body.classList.remove('sl-modal-open');
      document.body.style.overflow = '';
    }
    return () => {
      document.body.classList.remove('sl-modal-open');
      document.body.style.overflow = '';
    };
  }, [isAnyModalOpen]);

  // Quick Song Drawer Search
  useEffect(() => {
    if (!isQuickDrawerOpen) return undefined;
    window.clearTimeout(quickSearchTimerRef.current);
    const query = quickQuery.trim();

    quickSearchTimerRef.current = window.setTimeout(() => {
      setQuickLoading(true);
      fetch(`/setlists_api.php?action=search_songs&q=${encodeURIComponent(query)}`)
        .then(res => res.json())
        .then(data => setQuickResults(Array.isArray(data) ? data.slice(0, 25) : []))
        .catch(err => console.error(err))
        .finally(() => setQuickLoading(false));
    }, query ? 200 : 0);

    return () => window.clearTimeout(quickSearchTimerRef.current);
  }, [isQuickDrawerOpen, quickQuery]);

  // Add Song
  const handleAddSong = async (songId, songKey = null) => {
    triggerHaptic('success');
    setAddedIds(prev => ({ ...prev, [songId]: true }));
    try {
      const res = await fetch('/setlists_api.php?action=add_song_to_setlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          setlist_id: id,
          song_id: songId,
          target_key: songKey || null
        })
      });
      const data = await res.json();
      if (data.ok) {
        showToast('✓ Երգն ավելացվեց երգացանկում');
        fetchSetlist();
      } else {
        alert(data.error || t('setlists.errorOccurred'));
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Quick Inline Key Transpose
  const handleQuickKeyChange = async (item, newKey, e) => {
    if (e) e.stopPropagation();
    triggerHaptic('success');
    const updatedKey = newKey === 'ORIGINAL' ? '' : newKey;

    setItems(prev => {
      const next = prev.map(i => i.id === item.id ? { ...i, target_key: updatedKey } : i);
      updateCachedItems(next);
      return next;
    });
    setActiveKeyPickerItemId(null);
    showToast(updatedKey ? `✓ Տոնայնությունը փոխվեց՝ ${updatedKey}` : '✓ Տոնայնությունը վերականգնվեց (բնօրինակ)');

    try {
      const res = await fetch('/setlists_api.php?action=update_setlist_item', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          item_id: item.id,
          title: item.title || '',
          duration: item.duration || '',
          bpm: item.bpm || '',
          capo: item.capo || '',
          target_key: updatedKey,
          notes: item.notes || '',
          transition_type: item.transition_type || ''
        })
      });
      const data = await res.json();
      if (!data.ok) {
        fetchSetlist();
      }
    } catch (err) {
      console.error(err);
      fetchSetlist();
    }
  };

  // Quick BPM Tap / Metronome Pulse
  const handleQuickBpmPulse = (bpm, e) => {
    if (e) e.stopPropagation();
    const numBpm = Number.parseInt(bpm, 10);
    if (!numBpm || numBpm <= 0) return;
    triggerHaptic('medium');
    showToast(`⏱ ${numBpm} BPM (տեմպի ազդանշան)`);
    const intervalMs = Math.round(60000 / numBpm);
    let count = 0;
    const pulseTimer = setInterval(() => {
      count++;
      triggerHaptic(count % 4 === 0 ? 'heavy' : 'light');
      if (count >= 3) clearInterval(pulseTimer);
    }, intervalMs);
  };

  // Add Section
  const handleCreateSection = async (titleToAdd) => {
    const finalTitle = (titleToAdd || sectionTitle).trim();
    if (!finalTitle || sectionSaving) return;
    setSectionSaving(true);
    try {
      const res = await fetch('/setlists_api.php?action=add_section_to_setlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setlist_id: id, title: finalTitle })
      });
      const data = await res.json();
      if (data.ok) {
        setIsAddSectionOpen(false);
        setSectionTitle('');
        fetchSetlist();
      } else {
        alert(data.error || t('setlists.errorOccurred'));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSectionSaving(false);
    }
  };

  // Reordering
  const persistReorder = async (nextItems) => {
    updateCachedItems(nextItems);
    const payload = nextItems.map((item, idx) => ({ id: item.id, position: idx + 1 }));
    await fetch('/setlists_api.php?action=reorder_setlist_items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setlist_id: id, items: payload })
    });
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
      fetchSetlist();
    }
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

  const moveToExtremity = async (index, position, e) => {
    if (e) e.stopPropagation();
    if (position === 'top' && index === 0) return;
    if (position === 'bottom' && index === items.length - 1) return;

    const nextItems = [...items];
    const [moved] = nextItems.splice(index, 1);
    if (position === 'top') {
      nextItems.unshift(moved);
    } else {
      nextItems.push(moved);
    }
    setItems(nextItems);

    try {
      await persistReorder(nextItems);
    } catch (err) {
      console.error(err);
      fetchSetlist();
    }
  };

  // Find closest drop target element using vertical center distance
  const findDropTargetAtY = (clientY, activeId) => {
    const cards = document.querySelectorAll('.sla-item-list [data-item-id]');
    if (!cards || !cards.length) return null;
    let closestId = null;
    let minDistance = Infinity;

    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const id = card.getAttribute('data-item-id');
      if (activeId && String(id) === String(activeId)) continue;
      const rect = card.getBoundingClientRect();
      if (clientY >= rect.top && clientY <= rect.bottom) {
        return id;
      }
      const centerY = rect.top + rect.height / 2;
      const distance = Math.abs(clientY - centerY);
      if (distance < minDistance) {
        minDistance = distance;
        closestId = id;
      }
    }
    return closestId;
  };

  const stopAutoScroll = () => {
    if (autoScrollFrameRef.current) {
      cancelAnimationFrame(autoScrollFrameRef.current);
      autoScrollFrameRef.current = null;
    }
  };

  const startAutoScroll = () => {
    if (autoScrollFrameRef.current) return;

    const scrollLoop = () => {
      const { activeId, currentY, didMove } = touchDragStateRef.current;
      if (!activeId || !didMove) {
        autoScrollFrameRef.current = null;
        return;
      }

      const threshold = 50;
      const viewHeight = window.innerHeight;
      let scrollSpeed = 0;

      if (currentY > 0 && currentY < threshold && window.scrollY > 0) {
        const factor = (threshold - currentY) / threshold;
        scrollSpeed = -Math.max(2, Math.round(factor * 10));
      } else if (currentY > viewHeight - threshold) {
        const factor = (currentY - (viewHeight - threshold)) / threshold;
        scrollSpeed = Math.max(2, Math.round(factor * 10));
      }

      if (scrollSpeed !== 0) {
        window.scrollBy({ top: scrollSpeed, behavior: 'auto' });
        const newTargetId = findDropTargetAtY(currentY, activeId);
        if (newTargetId && newTargetId !== touchDragStateRef.current.currentTargetId) {
          touchDragStateRef.current.currentTargetId = newTargetId;
          setTouchDropTargetId(newTargetId);
          triggerHaptic('Light');
        }
      }

      autoScrollFrameRef.current = requestAnimationFrame(scrollLoop);
    };

    autoScrollFrameRef.current = requestAnimationFrame(scrollLoop);
  };

  const handleTouchMoveReorder = (e) => {
    const { activeId, startY } = touchDragStateRef.current;
    if (!activeId) return;
    const touch = e.touches ? e.touches[0] : e;
    if (!touch) return;

    if (e.cancelable) {
      e.preventDefault();
    }

    const deltaY = touch.clientY - startY;
    if (Math.abs(deltaY) > 6) {
      if (!touchDragStateRef.current.didMove) {
        touchDragStateRef.current.didMove = true;
        startAutoScroll();
      }
    }

    touchDragStateRef.current.currentY = touch.clientY;
    touchDragStateRef.current.currentX = touch.clientX;

    // Real-time hardware-accelerated visual translation of the dragging card
    if (draggedCardElementRef.current) {
      draggedCardElementRef.current.style.transform = `translate3d(0, ${deltaY}px, 0) scale(1.035)`;
      draggedCardElementRef.current.style.zIndex = '9999';
      draggedCardElementRef.current.style.transition = 'none';
    }

    const targetId = findDropTargetAtY(touch.clientY, activeId);
    if (targetId && targetId !== touchDragStateRef.current.currentTargetId) {
      touchDragStateRef.current.currentTargetId = targetId;
      setTouchDropTargetId(targetId);
      triggerHaptic('Light');
    }
  };

  const handleTouchEndReorder = () => {
    window.removeEventListener('touchmove', handleTouchMoveReorder);
    window.removeEventListener('touchend', handleTouchEndReorder);
    window.removeEventListener('touchcancel', handleTouchEndReorder);

    stopAutoScroll();

    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    if (draggedCardElementRef.current) {
      draggedCardElementRef.current.style.transform = '';
      draggedCardElementRef.current.style.zIndex = '';
      draggedCardElementRef.current.style.transition = '';
      draggedCardElementRef.current = null;
    }

    if (typeof window !== 'undefined') {
      window.__wpIsDragging = false;
      document.body.classList.remove('is-touch-dragging-active');
    }

    const { activeId, currentTargetId, didMove } = touchDragStateRef.current;
    if (didMove) {
      dragCooldownRef.current = Date.now() + 500;
    }
    if (activeId && currentTargetId && String(activeId) !== String(currentTargetId)) {
      triggerHaptic('Medium');
      reorderByItemId(activeId, currentTargetId);
    }
    touchDragStateRef.current = {
      activeId: null,
      startY: 0,
      currentY: 0,
      currentX: 0,
      currentTargetId: null,
      didMove: false,
    };
    setTouchDraggingId(null);
    setTouchDropTargetId(null);
  };

  // Touch reorder handlers for mobile drag & drop
  const handleTouchStartReorder = (e, itemId, explicitCardEl = null) => {
    if (!canEdit) return;
    const touch = e.touches ? e.touches[0] : e;
    if (!touch) return;

    if (e.cancelable) {
      e.preventDefault();
    }

    const cardEl = explicitCardEl || (e.currentTarget ? e.currentTarget.closest('[data-item-id]') : null);
    draggedCardElementRef.current = cardEl;

    if (typeof window !== 'undefined') {
      window.__wpIsDragging = true;
      document.body.classList.add('is-touch-dragging-active');
    }

    touchDragStateRef.current = {
      activeId: itemId,
      startY: touch.clientY,
      currentY: touch.clientY,
      currentX: touch.clientX,
      currentTargetId: itemId,
      didMove: false,
    };
    setTouchDraggingId(itemId);
    setTouchDropTargetId(itemId);

    triggerHaptic('Medium');

    if (activeTouchListenersRef.current) {
      const prev = activeTouchListenersRef.current;
      window.removeEventListener('touchmove', prev.move);
      window.removeEventListener('touchend', prev.end);
      window.removeEventListener('touchcancel', prev.end);
    }
    activeTouchListenersRef.current = { move: handleTouchMoveReorder, end: handleTouchEndReorder };
    window.addEventListener('touchmove', handleTouchMoveReorder, { passive: false });
    window.addEventListener('touchend', handleTouchEndReorder, { passive: false });
    window.addEventListener('touchcancel', handleTouchEndReorder, { passive: false });
  };

  useEffect(() => {
    return () => {
      stopAutoScroll();
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      if (activeTouchListenersRef.current) {
        const active = activeTouchListenersRef.current;
        window.removeEventListener('touchmove', active.move);
        window.removeEventListener('touchend', active.end);
        window.removeEventListener('touchcancel', active.end);
        activeTouchListenersRef.current = null;
      }
      if (typeof window !== 'undefined') {
        window.__wpIsDragging = false;
        document.body.classList.remove('is-touch-dragging-active');
      }
    };
  }, []);

  // Card-level touch handler supporting press-and-hold (long-press) drag
  const handleCardTouchStart = (e, item) => {
    if (!canEdit) return;
    const touch = e.touches ? e.touches[0] : null;
    if (!touch) return;

    const cardEl = e.currentTarget;
    touchStartPosRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      itemId: item.id,
      cardEl
    };

    if (isReorderMode) {
      if (e.cancelable) e.preventDefault();
      handleTouchStartReorder(e, item.id, cardEl);
      return;
    }

    clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      handleTouchStartReorder(e, item.id, cardEl);
    }, 220);
  };

  const handleCardTouchMove = (e) => {
    const touch = e.touches ? e.touches[0] : null;
    if (!touch) return;

    if (touchDragStateRef.current.activeId) {
      return;
    }

    if (longPressTimerRef.current) {
      const dist = Math.hypot(
        touch.clientX - touchStartPosRef.current.x,
        touch.clientY - touchStartPosRef.current.y
      );
      if (dist > 8) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    }
  };

  const handleCardTouchEnd = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (touchDragStateRef.current.activeId) {
      handleTouchEndReorder();
    }
  };

  // Toggle selection of a song in Quick Drawer
  const toggleSongSelection = (songId) => {
    setSelectedSongIds(prev => {
      const next = new Set(prev);
      if (next.has(songId)) next.delete(songId);
      else next.add(songId);
      return next;
    });
  };

  // Batch add selected songs to setlist
  const handleBatchAddSongs = async () => {
    if (!selectedSongIds.size || isBatchAdding) return;
    setIsBatchAdding(true);
    const ids = Array.from(selectedSongIds);
    try {
      await Promise.all(
        ids.map(songId =>
          fetch('/setlists_api.php?action=add_song_to_setlist', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ setlist_id: id, song_id: songId })
          }).then(() => {
            setAddedIds(prev => ({ ...prev, [songId]: true }));
          })
        )
      );
      setSelectedSongIds(new Set());
      await fetchSetlist();
      showToast(language === 'am' ? `✓ ${ids.length} երգ ավելացվեց երգացանկում` : `✓ Added ${ids.length} songs to setlist`);
    } catch (err) {
      console.error(err);
      alert(t('setlists.errorOccurred'));
    } finally {
      setIsBatchAdding(false);
    }
  };

  // Copy setlist formatted cleanly as text for WhatsApp / Telegram
  const copySetlistAsText = async () => {
    if (!setlistData || !items.length) return;
    const formattedDate = formatSetlistDate(setlistData.service_date, setlistData.service_date_end, isNativeApp);
    const dateStr = formattedDate ? `📅 ${formattedDate}\n` : '';
    const header = `🎵 ${setlistData.name || 'Երգացանկ'}\n${dateStr}\n`;
    
    let songNum = 0;
    const lines = items.map(item => {
      if (item.item_type === 'section') {
        return `\n--- 📌 ${item.title} ---`;
      }
      songNum++;
      const title = getLocalizedTitle(item, language);
      const key = item.target_key || item.song_key ? ` (${item.target_key || item.song_key})` : '';
      const capo = item.capo > 0 ? ` [Capo ${item.capo}]` : '';
      const artist = item.artist || item.song_artist ? ` - ${item.artist || item.song_artist}` : '';
      return `${songNum}. ${title}${artist}${key}${capo}`;
    });

    const footer = `\n\n🔗 ${window.location.origin}/setlists/${id}`;
    const fullText = header + lines.join('\n') + footer;

    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(fullText);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = fullText;
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      showToast(language === 'am' ? '✓ Երգերի ցանկը պատճենվեց չաթի համար' : '✓ Setlist copied for chat');
    } catch (err) {
      console.error(err);
    }
  };

  // Remove Item
  const removeItem = async (itemId, e) => {
    if (e) e.stopPropagation();
    if (!window.confirm(t('setlists.confirmRemove', 'Հեռացնե՞լ այս երգը երգացանկից:'))) return;
    try {
      const res = await fetch('/setlists_api.php?action=remove_setlist_item', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item_id: itemId })
      });
      const data = await res.json();
      if (data.ok) {
        setItems(prev => {
          const next = prev.filter(i => i.id !== itemId);
          updateCachedItems(next);
          return next;
        });
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Item Edit
  const openItemEdit = (item, e) => {
    e.stopPropagation();
    setEditingItem(item);
    const validBpm = (item.bpm && parseInt(item.bpm, 10) > 0)
      ? item.bpm
      : (item.original_bpm && parseInt(item.original_bpm, 10) > 0 ? item.original_bpm : '');

    setItemForm({
      title: item.title || '',
      duration: item.duration || '',
      bpm: validBpm,
      capo: item.capo || '',
      target_key: item.target_key || '',
      notes: item.notes || '',
      transition_type: item.transition_type || ''
    });
  };

  const handleItemEditSubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch('/setlists_api.php?action=update_setlist_item', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item_id: editingItem.id, ...itemForm })
      });
      const data = await res.json();
      if (data.ok) {
        setItems(prev => {
          const next = prev.map(i => i.id === editingItem.id ? { ...i, ...itemForm } : i);
          updateCachedItems(next);
          return next;
        });
        setEditingItem(null);
        fetchSetlist();
      } else {
        alert(data.error || t('setlists.errorOccurred'));
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Edit Settings Modal
  const openEditSettings = () => {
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

  const closeEditSettings = () => {
    setIsEditingSettings(false);
    if (isEditRoute) {
      navigate(`/setlists/${id}`, { replace: true });
    }
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editName.trim() || editSaving) return;
    setEditSaving(true);
    try {
      const payload = {
        setlist_id: id,
        name: editName,
        description: editDesc,
        service_date: editDate,
        service_date_end: editIsDateRange && editDateEnd && editDateEnd !== editDate ? editDateEnd : '',
        service_type: setlistData.service_type || ''
      };
      const res = await fetch('/setlists_api.php?action=update_setlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.ok) {
        closeEditSettings();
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

  const handleDeleteSetlist = async () => {
    const confirmMsg = isOwner
      ? t('setlists.confirmDelete', 'Վստա՞հ եք, որ ցանկանում եք ջնջել այս երգացանկը:')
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

  // Team Modal Handlers
  const openTeamModal = async () => {
    setIsTeamModalOpen(true);
    setUserSearchQuery('');
    setUserSearchResults([]);
    setFriendsLoading(true);
    try {
      const [teamRes, friendsRes] = await Promise.all([
        fetch(`/setlists_api.php?action=get_setlist_team&setlist_id=${id}`),
        fetch('/friends_api.php?action=get_friends')
      ]);
      const teamData = await teamRes.json();
      const friendsData = await friendsRes.json();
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

  // Live auto-search with debounce as user types
  useEffect(() => {
    if (!isTeamModalOpen) return;
    const q = userSearchQuery.trim();
    if (!q) {
      setUserSearchResults([]);
      setUserSearching(false);
      return;
    }

    setUserSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/friends_api.php?action=search_users&q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (data.ok) {
          setUserSearchResults(data.users || []);
        }
      } catch (err) {
        console.error(err);
      } finally {
        setUserSearching(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [userSearchQuery, isTeamModalOpen]);

  const handleUserSearch = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const q = userSearchQuery.trim();
    if (!q) return;
    setUserSearching(true);
    try {
      const res = await fetch(`/friends_api.php?action=search_users&q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (data.ok) setUserSearchResults(data.users || []);
    } catch (err) {
      console.error(err);
    } finally {
      setUserSearching(false);
    }
  };

  const addTeamMember = (u) => {
    const userId = Number(u.id || u.friend_id || 0);
    if (!userId) return;
    const userName = u.name || u.username || u.email || 'Անանուն';
    if (team.some(tItem => Number(tItem.user_id) === userId)) return;
    setTeam(prev => [...prev, { user_id: userId, user_name: userName, role_name: 'Վոկալ' }]);
    triggerHaptic('Light');

    // Automatically send a friend request if not already friends
    fetch('/friends_api.php?action=add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId })
    }).catch(() => {});

    showToast(language === 'am' ? `✓ ${userName} ավելացվեց (ընկերության հայտը ուղարկված է)` : `✓ Added ${userName} (friend request sent)`);
  };

  const removeTeamMember = (userId) => {
    setTeam(prev => prev.filter(tItem => Number(tItem.user_id) !== Number(userId)));
    triggerHaptic('Light');
  };

  const updateTeamRole = (userId, role) => {
    setTeam(team.map(tItem => tItem.user_id === userId ? { ...tItem, role_name: role } : tItem));
  };

  const handleSaveTeam = async () => {
    setTeamSaving(true);
    try {
      const res = await fetch('/setlists_api.php?action=manage_setlist_team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          setlist_id: id,
          team,
          native_app: Capacitor.isNativePlatform()
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to save team');
      }
      if (data.chat_id) setTeamChatId(data.chat_id);

      // Read the saved value back before reporting success. This prevents the
      // modal from closing on a response that did not actually persist.
      const verifyRes = await fetch(`/setlists_api.php?action=get_setlist_team&setlist_id=${id}`);
      const verifyData = await verifyRes.json();
      if (!verifyRes.ok || !verifyData.ok) {
        throw new Error(verifyData.error || 'Team was saved but could not be reloaded');
      }
      setTeam(verifyData.team || []);
      if (verifyData.chat_id) setTeamChatId(verifyData.chat_id);
      else if (verifyData.chat_id === 0) setTeamChatId(null);

      setIsTeamModalOpen(false);
      window.dispatchEvent(new CustomEvent('worship:setlists-changed', { detail: { setlist_id: id } }));
      showToast(language === 'am'
        ? '✓ Թիմը պահպանվեց, նոր անդամները ծանուցվեցին խմբային չաթում'
        : '✓ Team saved and notified in team group chat');
    } catch (err) {
      console.error(err);
      showToast(language === 'am'
        ? `Չհաջողվեց պահպանել թիմը․ ${err.message}`
        : `Could not save team: ${err.message}`);
    } finally {
      setTeamSaving(false);
    }
  };

  // Share Modal Handlers
  const openShareModal = async () => {
    setIsShareModalOpen(true);
    setShareAsEditable(false);
    setShareLoading(true);
    setCopySuccess(false);
    setShareSearchQuery('');
    setShareServerUsers([]);
    try {
      const [chatRes, friendsRes, statusRes, accessRes] = await Promise.all([
        fetch('/chat_api.php?action=list_chats'),
        fetch('/friends_api.php?action=get_friends'),
        fetch(`/setlists_api.php?action=get_share_status&setlist_id=${id}`),
        fetch(`/setlists_api.php?action=list_setlist_access&setlist_id=${id}`)
      ]);
      const chatData = await chatRes.json();
      if (chatData.ok) setShareChats(chatData.chats || []);
      const friendsData = await friendsRes.json();
      if (friendsData.ok) setShareFriends(friendsData.friends || []);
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
    } finally {
      setShareLoading(false);
    }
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
    } finally {
      setGeneratingLink(false);
    }
  };

  const handleCopyPublicLink = () => {
    if (!publicShareUrl) return;
    const fullUrl = window.location.origin + publicShareUrl;
    navigator.clipboard.writeText(fullUrl).then(() => {
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2500);
    }).catch(() => {
      alert('Failed to copy');
    });
  };

  const handleNativeShare = async () => {
    let fullUrl = publicShareUrl ? (window.location.origin + publicShareUrl) : null;
    if (!fullUrl) {
      try {
        const res = await fetch('/setlists_api.php?action=generate_share_link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ setlist_id: id }),
        });
        const data = await res.json();
        const token = data?.token || data?.share_token;
        if (data?.ok && token) {
          fullUrl = `${window.location.origin}/setlists/public?token=${token}`;
          setPublicShareUrl(data.share_url || `/setlists/public?token=${token}`);
        }
      } catch (err) {
        console.error(err);
      }
    }
    if (!fullUrl) {
      fullUrl = window.location.origin + `/setlists/${id}`;
    }

    const shareRes = await nativeShare({
      title: setlistData?.name || 'Երգացանկ',
      text: `🎵 Երգացանկ՝ ${setlistData?.name || ''}`,
      url: fullUrl,
      dialogTitle: setlistData?.name || 'Երգացանկ'
    });

    if (shareRes === 'copied') {
      handleCopyPublicLink();
    }
  };

  const handleShareToChat = async (chatId) => {
    setSharingChatId(chatId);
    try {
      const res = await fetch('/chat_api.php?action=send_message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          message: shareMessage.trim(),
          setlist_id: id,
          can_edit: shareAsEditable,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setIsShareModalOpen(false);
        setShareMessage('');
        alert(t('chat.sent', 'Ուղարկված է չաթում'));
      } else {
        alert('Error: ' + data.error);
      }
    } catch (e) {
      alert('Network error');
    } finally {
      setSharingChatId(null);
    }
  };

  // Live user search for share modal
  useEffect(() => {
    if (!isShareModalOpen) return;
    const q = shareSearchQuery.trim();
    if (q.length < 2) {
      setShareServerUsers([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/friends_api.php?action=search_users&q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (data.ok && Array.isArray(data.users)) {
          setShareServerUsers(data.users);
        }
      } catch (err) {
        console.error(err);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [shareSearchQuery, isShareModalOpen]);

  const shareRecipients = useMemo(() => {
    const list = [];
    const seenUserIds = new Set();
    const seenChatIds = new Set();

    // 1. Existing chats (both group and direct)
    for (const c of (shareChats || [])) {
      if (!c || seenChatIds.has(c.id)) continue;
      seenChatIds.add(c.id);

      const isGroup = c.type === 'group';
      const title = isGroup ? (c.name || 'Խումբ') : (c.participant_names || 'Անհայտ');
      const otherUid = c.other_user_id ? Number(c.other_user_id) : null;
      if (!isGroup && otherUid) {
        seenUserIds.add(otherUid);
      }

      list.push({
        type: 'chat',
        key: `chat_${c.id}`,
        chatId: c.id,
        isGroup,
        title,
        subTitle: isGroup ? 'Խումբ' : '',
        avatar: isGroup ? '👥' : (title ? title.charAt(0).toUpperCase() : '👤'),
        otherUserId: otherUid,
        raw: c,
      });
    }

    // 2. Friends who do not have an existing direct chat yet
    for (const f of (shareFriends || [])) {
      const fId = Number(f.friend_id || f.id || 0);
      if (!fId || seenUserIds.has(fId)) continue;
      seenUserIds.add(fId);

      const title = f.name || f.username || f.email || 'Ընկեր';
      const subTitle = (f.username ? `@${f.username}` : '') || f.email || '';
      list.push({
        type: 'friend',
        key: `user_${fId}`,
        userId: fId,
        isGroup: false,
        title,
        subTitle,
        avatar: title ? title.charAt(0).toUpperCase() : '👤',
        raw: f,
      });
    }

    // 3. Platform users matched by server search
    for (const u of (shareServerUsers || [])) {
      const uId = Number(u.id || 0);
      if (!uId || seenUserIds.has(uId)) continue;
      seenUserIds.add(uId);

      const title = u.name || u.username || u.email || 'Օգտատեր';
      const subTitle = (u.username ? `@${u.username}` : '') || u.email || '';
      list.push({
        type: 'friend',
        key: `user_${uId}`,
        userId: uId,
        isGroup: false,
        title,
        subTitle,
        avatar: title ? title.charAt(0).toUpperCase() : '👤',
        raw: u,
      });
    }

    // 4. Filter by search query
    const q = shareSearchQuery.trim().toLowerCase();
    if (!q) return list;

    return list.filter(item => {
      const t = (item.title || '').toLowerCase();
      const sub = (item.subTitle || '').toLowerCase();
      const rawName = (item.raw?.name || '').toLowerCase();
      const rawUser = (item.raw?.username || '').toLowerCase();
      const rawEmail = (item.raw?.email || '').toLowerCase();
      const rawPart = (item.raw?.participant_names || '').toLowerCase();
      return (
        t.includes(q) ||
        sub.includes(q) ||
        rawName.includes(q) ||
        rawUser.includes(q) ||
        rawEmail.includes(q) ||
        rawPart.includes(q)
      );
    });
  }, [shareChats, shareFriends, shareServerUsers, shareSearchQuery]);

  const handleShareToRecipient = async (item) => {
    if (sharingChatId) return;
    let targetChatId = item.chatId;

    if (!targetChatId && item.userId) {
      setSharingChatId(`user_${item.userId}`);
      try {
        let directRes = await fetch('/chat_api.php?action=get_direct_chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target_user_id: item.userId })
        });
        let directData = await directRes.json();

        // If not friends yet, send friend request and retry get_direct_chat
        if (!directData.ok && directData.error === 'Not friends') {
          try {
            await fetch('/friends_api.php?action=add', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ user_id: item.userId })
            });
            directRes = await fetch('/chat_api.php?action=get_direct_chat', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ target_user_id: item.userId })
            });
            directData = await directRes.json();
          } catch (e) {
            console.error(e);
          }
        }

        if (directData.ok && (directData.chat_id || directData.id)) {
          targetChatId = directData.chat_id || directData.id;
        } else {
          alert(directData.error || 'Չհաջողվեց ստեղծել չաթ');
          setSharingChatId(null);
          return;
        }
      } catch (err) {
        console.error(err);
        alert('Ցանցային սխալ');
        setSharingChatId(null);
        return;
      }
    }

    if (targetChatId) {
      await handleShareToChat(targetChatId);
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
        showToast(t('setlists.savedSuccess', 'Երգացանկը պահպանվեց ձեր հաշվում'));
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

  // Print documents
  const printDocuments = useMemo(() => {
    return items
      .reduce((state, item, index) => {
        if (item.item_type === 'section') {
          return { sectionTitle: item.title || '', documents: state.documents };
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

  if (authLoading || loading) {
    return <SetlistEditorSkeleton />;
  }

  if (error || !setlistData) {
    return (
      <div className="sla-page animate-fade-in">
        <div className="sla-empty-state" style={{ textAlign: 'center', padding: '60px 20px' }}>
          <div style={{ fontSize: '48px', marginBottom: '16px', opacity: 0.8 }}>🎵</div>
          <h3 style={{ marginBottom: '8px', color: '#fff' }}>
            {error || t('setlists.notFound', 'Երգացանկը չի գտնվել')}
          </h3>
          <p style={{ color: 'rgba(255,255,255,0.6)', maxWidth: '420px', margin: '0 auto 20px', fontSize: '14px', lineHeight: '1.5' }}>
            {!user 
              ? t('setlists.loginToViewPrivate', 'Եթե այս երգացանկը մասնավոր է, խնդրում ենք մուտք գործել ձեր հաշիվ:')
              : t('setlists.checkUrlOrAccess', 'Ստուգեք հղումը կամ համոզվեք, որ ունեք մուտքի իրավունք:')}
          </p>
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
            {!user && (
              <button 
                className="sla-btn-primary" 
                onClick={() => navigate(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`)}
              >
                {t('common.login', 'Մուտք')}
              </button>
            )}
            <button className="sla-btn-ghost" onClick={() => navigate('/setlists')}>
              {t('setlists.goBack', 'Գնալ Հետ')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="sla-page">
      {/* ── Toast notice ── */}
      {toastNotice && (
        <div className="sla-toast-notice animate-fade-in">
          {toastNotice}
        </div>
      )}

      {/* ── Offline banner ── */}
      {!isOnline && (
        <div className="sla-offline-banner animate-fade-in">
          <strong>Օֆլայն ռեժիմ</strong> — Դիտում եք քեշից: Փոփոխությունները կպահպանվեն կապը վերականգնելուց հետո:
        </div>
      )}

      {/* ── Top Navigation Bar ── */}
      <div className="sla-nav-bar">
        <button className="sla-back-btn" onClick={() => navigate('/setlists')} aria-label="Գնալ հետ" title="Գնալ հետ">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4">
            <polyline points="15 18 9 12 15 6"></polyline>
          </svg>
        </button>

        <div className="sla-nav-actions">
          <button
            type="button"
            className="sla-action-btn sla-action-btn--live"
            onClick={() => {
              triggerHaptic('medium');
              navigate(`/setlists/${id}/live`);
            }}
            title="Բացել Live Ռեժիմ"
          >
            <span className="sla-live-dot" />
            <span>Live</span>
          </button>

          <button
            type="button"
            className="sla-action-btn"
            onClick={() => {
              triggerHaptic('light');
              copySetlistAsText();
            }}
            title="Պատճենել տեքստով (WhatsApp / Telegram)"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
            </svg>
            <span>Չաթի տեքստ</span>
          </button>

          <button
            type="button"
            className="sla-action-btn sla-action-btn--icon-only"
            onClick={async () => {
              triggerHaptic('light');
              if (isNativeApp) {
                const formattedShareDate = formatSetlistDate(
                  setlistData?.service_date,
                  setlistData?.service_date_end,
                  true
                );
                const res = await nativeShare({
                  title: setlistData?.name || 'Երգացանկ',
                  text: `🎵 ${setlistData?.name || 'Երգացանկ'}${formattedShareDate ? ` (${formattedShareDate})` : ''}`,
                  url: `${window.location.origin}/setlists/${id}`,
                  dialogTitle: 'Կիսվել երգացանկով'
                });
                if (res) return;
              }
              openShareModal();
            }}
            title="Կիսվել"
            aria-label="Կիսվել"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="18" cy="5" r="3"></circle>
              <circle cx="6" cy="12" r="3"></circle>
              <circle cx="18" cy="19" r="3"></circle>
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
            </svg>
          </button>

          <button
            type="button"
            className="sla-action-btn sla-action-btn--icon-only"
            onClick={() => {
              triggerHaptic('light');
              setIsPrintOpen(true);
            }}
            title="Տպել / PDF"
            aria-label="Տպել"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="6 9 6 2 18 2 18 9"></polyline>
              <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
              <rect x="6" y="14" width="12" height="8"></rect>
            </svg>
          </button>

          {canEdit && (
            <button
              type="button"
              className="sla-action-btn sla-action-btn--icon-only"
              onClick={() => {
                triggerHaptic('light');
                openEditSettings();
              }}
              title="Կարգավորումներ"
              aria-label="Կարգավորումներ"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 20h9"></path>
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* ── Setlist Hero Header ── */}
      <div className="sla-hero">
        <h1 className="sla-title">{setlistData.name}</h1>
        <div className="sla-meta-chips">
          {setlistData.service_date && (
            <span className="sla-chip sla-chip--date">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
              <span>{formatSetlistDate(setlistData.service_date, setlistData.service_date_end, isNativeApp)}</span>
            </span>
          )}
          {durationStats.total > 0 && (
            <span
              className="sla-chip sla-chip--duration"
              title={durationStats.isEstimate ? `Մոտավոր տևողություն (${durationStats.missingCount} երգ չունի տևողություն, լռելյայն ~4.5 ր/երգ)` : 'Ընդհանուր տևողություն'}
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
              <span>{durationStats.isEstimate ? `~${durationStats.total}` : durationStats.total} րոպե</span>
            </span>
          )}
          <span className="sla-chip">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
            <span>{songItems.length} երգ</span>
          </span>
          {team.length > 0 && (
            <span className="sla-chip sla-chip--team" onClick={openTeamModal} title="Տեսնել թիմը">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
              <span>{team.length} անդամ</span>
            </span>
          )}
          {teamChatId ? (
            <span
              className="sla-chip sla-chip--chat"
              style={{
                background: 'rgba(0, 212, 255, 0.14)',
                color: '#00d4ff',
                border: '1px solid rgba(0, 212, 255, 0.35)',
                cursor: 'pointer'
              }}
              onClick={() => navigate(`/chat/${teamChatId}`)}
              title="Բացել թիմային չաթը"
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
              <span>Թիմի չաթ</span>
            </span>
          ) : null}
          {isOwner && (
            <>
              <span className="sla-chip sla-chip--views" title={t('setlists.viewsCountTooltip', 'Դիտումների քանակ հղումով')}>
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                <span>{setlistData.views_count || 0} {t('setlists.viewsCount', 'դիտում')}</span>
              </span>
              {(allCoUsers.length > 0 || (setlistData.saves_count && setlistData.saves_count > 0) || (setlistData.collaborators_count && setlistData.collaborators_count > 0)) && (
                <span
                  className="sla-chip sla-chip--clickable"
                  onClick={() => setIsSavesModalOpen(true)}
                  style={{ cursor: 'pointer', background: 'rgba(0, 212, 255, 0.12)', color: '#00d4ff', borderColor: 'rgba(0, 212, 255, 0.3)' }}
                  title="Տեսնել և կառավարել համատեղ օգտագործողներին"
                >
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><polyline points="17 11 19 13 23 9"/></svg>
                  <span>{allCoUsers.length || setlistData.collaborators_count || setlistData.saves_count} {t('setlists.coUsersCount', 'մասնակից')}</span>
                </span>
              )}
            </>
          )}
        </div>
        {setlistData.description && (
          <div className="sla-desc-card">
            {setlistData.description}
          </div>
        )}
      </div>

      {!isOwner && (
        <div className="sla-shared-banner animate-fade-in" style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          padding: '12px 16px',
          margin: '0 16px 16px',
          borderRadius: '16px',
          background: 'rgba(0, 212, 255, 0.1)',
          border: '1px solid rgba(0, 212, 255, 0.25)',
          color: '#fff'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#00d4ff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '13px', fontWeight: 700 }}>
                {t('setlists.sharedSetlistBannerTitle', 'Համատեղ երգացանկ')}
              </div>
              <div style={{ fontSize: '11.5px', color: 'rgba(255, 255, 255, 0.7)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {setlistData.owner_name
                  ? `${t('setlists.author', 'Հեղինակ')}՝ ${setlistData.owner_name} • ${canEdit ? t('setlists.canEditMode', 'Խմբագրման իրավունքով') : t('setlists.readOnlyMode', 'Դիտման ռեժիմ (խմբագրումը թույլատրում է ստեղծողը)')}`
                  : (canEdit ? t('setlists.canEditMode', 'Խմբագրման իրավունքով') : t('setlists.readOnlyMode', 'Դիտման ռեժիմ'))}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            {setlistData.is_saved ? (
              <>
                <div style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '6px 12px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  borderRadius: '20px',
                  whiteSpace: 'nowrap',
                  background: 'rgba(0, 212, 255, 0.15)',
                  color: '#00d4ff',
                  border: '1px solid rgba(0, 212, 255, 0.3)'
                }}>
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  <span>{t('setlists.savedInYourAccountShort', 'Պահպանված է')}</span>
                </div>
                <button
                  type="button"
                  onClick={handleDeleteSetlist}
                  title={t('setlists.removeFromMyList', 'Հեռացնել իմ ցանկից')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '6px 10px',
                    fontSize: '11.5px',
                    fontWeight: 600,
                    borderRadius: '20px',
                    border: '1px solid rgba(255, 68, 68, 0.35)',
                    background: 'rgba(255, 68, 68, 0.12)',
                    color: '#ff6b6b',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="3 6 5 6 21 6"></polyline>
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                  </svg>
                  <span>{t('setlists.removeShort', 'Հեռացնել')}</span>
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
                  gap: '5px',
                  padding: '6px 14px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  borderRadius: '20px',
                  whiteSpace: 'nowrap',
                  background: 'linear-gradient(135deg, #00d4ff, #0072ff)',
                  color: '#fff',
                  border: 'none',
                  cursor: isSavingToAccount ? 'wait' : 'pointer',
                  boxShadow: '0 2px 8px rgba(0, 212, 255, 0.35)'
                }}
              >
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.5">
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

      {/* ── Main Action Controls ── */}
      {canEdit && (
        <div className="sla-actions-panel">
          <button
            type="button"
            className="sla-hero-add-btn"
            onClick={() => {
              triggerHaptic('medium');
              setQuickQuery('');
              setIsQuickDrawerOpen(true);
            }}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4">
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
            <span>Ավելացնել երգ</span>
          </button>

          <div className="sla-sub-actions-grid">
            <button
              type="button"
              className="sla-sub-btn"
              onClick={() => {
                triggerHaptic('light');
                openTeamModal();
              }}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
                <circle cx="9" cy="7" r="4"></circle>
                <path d="M23 21v-2a4 4 0 0 0-3-3.87"></path>
                <path d="M16 3.13a4 4 0 0 1 0 7.75"></path>
              </svg>
              <span>Թիմ</span>
              {team.length > 0 && <span className="sla-sub-badge">{team.length}</span>}
            </button>

            {teamChatId ? (
              <button
                type="button"
                className="sla-sub-btn"
                onClick={() => {
                  triggerHaptic('light');
                  navigate(`/chat/${teamChatId}`);
                }}
                style={{ color: '#00d4ff' }}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
                </svg>
                <span>Թիմի չաթ</span>
              </button>
            ) : null}

            <button
              type="button"
              className="sla-sub-btn"
              onClick={() => {
                triggerHaptic('light');
                setIsAddSectionOpen(true);
              }}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="4" y1="6" x2="20" y2="6"></line>
                <line x1="4" y1="12" x2="20" y2="12"></line>
                <line x1="4" y1="18" x2="14" y2="18"></line>
              </svg>
              <span>Բաժին</span>
            </button>

            <button
              type="button"
              className="sla-sub-btn"
              onClick={() => {
                triggerHaptic('light');
                openEditSettings();
              }}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="3"></circle>
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
              </svg>
              <span>Կարգավ.</span>
            </button>

            {items.length > 1 && (
              <button
                type="button"
                className={`sla-sub-btn ${isReorderMode ? 'sla-sub-btn--active' : ''}`}
                onClick={() => {
                  triggerHaptic('medium');
                  setIsReorderMode(prev => !prev);
                }}
                title="Երգերի վերադասավորման ռեժիմ"
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M7 15l5 5 5-5"></path>
                  <path d="M7 9l5-5 5 5"></path>
                </svg>
                <span>{isReorderMode ? 'Ավարտել' : 'Դասավորել'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── Reorder Mode Active Banner ── */}
      {isReorderMode && (
        <div className="sla-reorder-banner animate-fade-in">
          <div className="sla-reorder-banner-info">
            <span className="sla-reorder-badge">ՌԵԺԻՄ</span>
            <span className="sla-reorder-title">Երգերի վերադասավորում</span>
          </div>
          <button
            type="button"
            className="sla-reorder-done-btn"
            onClick={() => setIsReorderMode(false)}
          >
            ✓ Պատրաստ է
          </button>
        </div>
      )}

      {/* ── Setlist Items List ── */}
      <div className="sla-item-list" data-no-ptr="true">
        {items.length === 0 ? (
          <div className="sla-empty-state animate-fade-in">
            <div className="sla-empty-icon">
              <svg viewBox="0 0 24 24" width="36" height="36" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M9 18V5l12-2v13"></path>
                <circle cx="6" cy="18" r="3"></circle>
                <circle cx="18" cy="16" r="3"></circle>
              </svg>
            </div>
            <h3 className="sla-empty-title">{t('setlists.emptySetlist', 'Երգացանկը դատարկ է')}</h3>
            <p className="sla-empty-subtitle">Ավելացրեք երգեր կամ բաժիններ ծառայությունը կազմակերպելու համար</p>
            {canEdit && (
              <button
                type="button"
                className="sla-empty-btn"
                onClick={() => {
                  setQuickQuery('');
                  setIsQuickDrawerOpen(true);
                }}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <line x1="12" y1="5" x2="12" y2="19"></line>
                  <line x1="5" y1="12" x2="19" y2="12"></line>
                </svg>
                <span>Ավելացնել երգ</span>
              </button>
            )}
          </div>
        ) : (
          (() => {
            let songCount = 0;
            return items.map((item, idx) => {
              if (item.item_type === 'section') {
                return (
                  <div
                    key={item.id}
                    data-item-id={item.id}
                    className={`sla-section-card ${isReorderMode ? 'is-reorder-mode' : ''} ${(draggingItemId === item.id || touchDraggingId === item.id) ? 'is-dragging is-touch-dragging' : ''} ${(dropTargetItemId === item.id || touchDropTargetId === item.id) ? 'is-drop-target is-touch-target' : ''}`}
                    draggable={canEdit}
                    onTouchStart={(e) => handleCardTouchStart(e, item)}
                    onTouchMove={handleCardTouchMove}
                    onTouchEnd={handleCardTouchEnd}
                    onTouchCancel={handleCardTouchEnd}
                    onDragStart={() => setDraggingItemId(item.id)}
                    onDragOver={e => { if (canEdit) { e.preventDefault(); setDropTargetItemId(item.id); } }}
                    onDragLeave={() => setDropTargetItemId(null)}
                    onDrop={e => { e.preventDefault(); reorderByItemId(draggingItemId, item.id); setDraggingItemId(null); setDropTargetItemId(null); }}
                    onDragEnd={() => { setDraggingItemId(null); setDropTargetItemId(null); }}
                  >
                    {canEdit && (
                      <span
                        className={`sla-drag-handle ${isReorderMode ? 'sla-drag-handle--prominent' : ''}`}
                        aria-hidden="true"
                        title="Քաշել վերադասավորելու համար"
                        onTouchStart={(e) => {
                          e.stopPropagation();
                          if (e.cancelable) e.preventDefault();
                          if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                          const cardEl = e.currentTarget.closest('[data-item-id]');
                          handleTouchStartReorder(e, item.id, cardEl);
                        }}
                      >
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                          <circle cx="9" cy="5" r="1.7" />
                          <circle cx="15" cy="5" r="1.7" />
                          <circle cx="9" cy="12" r="1.7" />
                          <circle cx="15" cy="12" r="1.7" />
                          <circle cx="9" cy="19" r="1.7" />
                          <circle cx="15" cy="19" r="1.7" />
                        </svg>
                      </span>
                    )}
                    <div className="sla-section-info">
                      <span className="sla-section-icon">
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>
                      </span>
                      <h4 className="sla-section-title">{item.title}</h4>
                    </div>

                    {canEdit && (
                      isReorderMode ? (
                        <div className="sla-reorder-mode-actions" onClick={e => e.stopPropagation()}>
                          <button
                            type="button"
                            className="sla-reorder-quick-btn"
                            onClick={e => {
                              triggerHaptic('medium');
                              moveToExtremity(idx, 'top', e);
                            }}
                            disabled={idx === 0}
                            title="Ամենասկիզբ"
                          >
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <path d="M5 4h14M12 20V8m-5 5l5-5 5 5"/>
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="sla-reorder-quick-btn"
                            onClick={e => {
                              triggerHaptic('light');
                              moveItem(idx, 'up', e);
                            }}
                            disabled={idx === 0}
                            title="Վերև"
                          >
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <polyline points="18 15 12 9 6 15"></polyline>
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="sla-reorder-quick-btn"
                            onClick={e => {
                              triggerHaptic('light');
                              moveItem(idx, 'down', e);
                            }}
                            disabled={idx === items.length - 1}
                            title="Ներքև"
                          >
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <polyline points="6 9 12 15 18 9"></polyline>
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="sla-reorder-quick-btn"
                            onClick={e => {
                              triggerHaptic('medium');
                              moveToExtremity(idx, 'bottom', e);
                            }}
                            disabled={idx === items.length - 1}
                            title="Ամենավերջ"
                          >
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <path d="M5 20h14M12 4v12m-5-5l5 5 5-5"/>
                            </svg>
                          </button>
                        </div>
                      ) : (
                        <div className="sla-item-actions" onClick={e => e.stopPropagation()}>
                          <div className="sla-reorder-pair">
                            <button
                              type="button"
                              className="sla-reorder-btn sla-reorder-btn--up"
                              onClick={e => {
                                triggerHaptic('light');
                                moveItem(idx, 'up', e);
                              }}
                              disabled={idx === 0}
                              title="Վերև"
                              aria-label="Վերև"
                            >
                              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4">
                                <polyline points="18 15 12 9 6 15"></polyline>
                              </svg>
                            </button>
                            <button
                              type="button"
                              className="sla-reorder-btn sla-reorder-btn--down"
                              onClick={e => {
                                triggerHaptic('light');
                                moveItem(idx, 'down', e);
                              }}
                              disabled={idx === items.length - 1}
                              title="Ներքև"
                              aria-label="Ներքև"
                            >
                              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4">
                                <polyline points="6 9 12 15 18 9"></polyline>
                              </svg>
                            </button>
                          </div>
                          <button
                            type="button"
                            className="sla-icon-action-btn"
                            onClick={e => {
                              triggerHaptic('light');
                              openItemEdit(item, e);
                            }}
                            title="Խմբագրել բաժինը"
                            aria-label="Խմբագրել բաժինը"
                          >
                            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M12 20h9"></path>
                              <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="sla-icon-action-btn sla-icon-action-btn--delete"
                            onClick={e => {
                              triggerHaptic('warning');
                              removeItem(item.id, e);
                            }}
                            title="Հեռացնել"
                            aria-label="Հեռացնել"
                          >
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2">
                              <line x1="18" y1="6" x2="6" y2="18"></line>
                              <line x1="6" y1="6" x2="18" y2="18"></line>
                            </svg>
                          </button>
                        </div>
                      )
                    )}
                  </div>
                );
              }

              songCount++;
              return (
                <React.Fragment key={item.id}>
                  <div
                    data-item-id={item.id}
                    className={`sla-song-card ${isReorderMode ? 'is-reorder-mode' : ''} ${(draggingItemId === item.id || touchDraggingId === item.id) ? 'is-dragging is-touch-dragging' : ''} ${(dropTargetItemId === item.id || touchDropTargetId === item.id) ? 'is-drop-target is-touch-target' : ''}`}
                    draggable={canEdit}
                    onTouchStart={(e) => handleCardTouchStart(e, item)}
                    onTouchMove={handleCardTouchMove}
                    onTouchEnd={handleCardTouchEnd}
                    onTouchCancel={handleCardTouchEnd}
                    onClick={() => {
                      if (isReorderMode || Date.now() < dragCooldownRef.current) return;
                      const q = new URLSearchParams();
                      if (id) {
                        q.set('setlist_id', String(id));
                        q.set('setlist', String(id));
                      }
                      if (item.id) {
                        q.set('setlist_item_id', String(item.id));
                      }
                      const effectiveKey = item.target_key || item.song_key;
                      if (effectiveKey) {
                        q.set('tkey', effectiveKey);
                      }
                      if (item.target_key) {
                        q.set('target_key', item.target_key);
                      }
                      if (item.song_key) {
                        q.set('key', item.song_key);
                      }
                      if (item.capo) {
                        q.set('capo', String(item.capo));
                        q.set('capo_mode', '1');
                      }
                      const qStr = q.toString();
                      triggerHaptic('light');
                      navigate(`/song/${item.song_id}${qStr ? '?' + qStr : ''}`);
                    }}
                    onDragStart={() => setDraggingItemId(item.id)}
                    onDragOver={e => { if (canEdit) { e.preventDefault(); setDropTargetItemId(item.id); } }}
                    onDragLeave={() => setDropTargetItemId(null)}
                    onDrop={e => { e.preventDefault(); reorderByItemId(draggingItemId, item.id); setDraggingItemId(null); setDropTargetItemId(null); }}
                    onDragEnd={() => { setDraggingItemId(null); setDropTargetItemId(null); }}
                  >
                    {canEdit && (
                      <span
                        className={`sla-drag-handle ${isReorderMode ? 'sla-drag-handle--prominent' : ''}`}
                        aria-hidden="true"
                        title="Քաշել վերադասավորելու համար"
                        onTouchStart={(e) => {
                          e.stopPropagation();
                          if (e.cancelable) e.preventDefault();
                          if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                          const cardEl = e.currentTarget.closest('[data-item-id]');
                          handleTouchStartReorder(e, item.id, cardEl);
                        }}
                      >
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                          <circle cx="9" cy="5" r="1.7" />
                          <circle cx="15" cy="5" r="1.7" />
                          <circle cx="9" cy="12" r="1.7" />
                          <circle cx="15" cy="12" r="1.7" />
                          <circle cx="9" cy="19" r="1.7" />
                          <circle cx="15" cy="19" r="1.7" />
                        </svg>
                      </span>
                    )}
                    <span className="sla-song-num">{String(songCount).padStart(2, '0')}</span>

                    <div
                      className="sla-song-cover"
                      style={getSongCoverStyle(item.song_id || idx, item.title || item.song_title || item.song_key || '')}
                    >
                      {(item.title || item.song_title || '')?.charAt(0)?.toUpperCase()}
                    </div>

                    <div className="sla-song-info">
                      <span className="sla-song-title">{getLocalizedTitle(item, language)}</span>
                      <div className="sla-song-subtitle">
                        <span className="sla-song-artist">
                          {item.artist || item.song_artist || t('songs.unknownArtist')}
                        </span>
                        <div className="sla-badges-row">
                          {(item.target_key || item.song_key) && (
                            <span
                              className={`sla-key-pill sla-key-pill--interactive ${activeKeyPickerItemId === item.id ? 'is-active' : ''}`}
                              onClick={(e) => {
                                if (!canEdit) return;
                                e.stopPropagation();
                                triggerHaptic('light');
                                setActiveKeyPickerItemId(activeKeyPickerItemId === item.id ? null : item.id);
                              }}
                              title={canEdit ? "Սեղմեք տոնայնությունը արագ փոխելու համար" : "Տոնայնություն"}
                            >
                              🎹 {item.target_key || item.song_key}
                            </span>
                          )}
                          {Number.parseInt(item.bpm, 10) > 0 && (
                            <span
                              className="sla-bpm-pill sla-bpm-pill--interactive"
                              onClick={(e) => handleQuickBpmPulse(item.bpm, e)}
                              title="Սեղմեք տեմպը (BPM) զգալու համար"
                            >
                              ⏱ {item.bpm} BPM
                            </span>
                          )}
                          {item.capo && (
                            <span className="sla-capo-pill">Capo {item.capo}</span>
                          )}
                          {item.duration ? (
                            <span className="sla-bpm-pill">{item.duration}ր</span>
                          ) : null}
                          <button
                            type="button"
                            className="sla-bpm-pill sla-bpm-pill--interactive"
                            style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              triggerHaptic('light');
                              const yt = item.youtube_url || item.youtube_link || '';
                              if (yt) {
                                window.open(yt, '_blank', 'noopener,noreferrer');
                              } else {
                                const q = encodeURIComponent(
                                  `${getLocalizedTitle(item, language)} ${item.artist || item.song_artist || ''} worship`.trim()
                                );
                                window.open(`https://www.youtube.com/results?search_query=${q}`, '_blank', 'noopener,noreferrer');
                              }
                            }}
                            title={language === 'ru' ? 'Репетиция (YouTube)' : language === 'en' ? 'Rehearsal (YouTube)' : 'Փորձ (YouTube)'}
                          >
                            ▶ {language === 'ru' ? 'Репетиция' : language === 'en' ? 'Rehearse' : 'Փորձ'}
                          </button>
                        </div>
                      </div>
                    </div>

                    {canEdit && (
                      isReorderMode ? (
                        <div className="sla-reorder-mode-actions" onClick={e => e.stopPropagation()}>
                          <button
                            type="button"
                            className="sla-reorder-quick-btn"
                            onClick={e => {
                              triggerHaptic('medium');
                              moveToExtremity(idx, 'top', e);
                            }}
                            disabled={idx === 0}
                            title="Ամենասկիզբ"
                          >
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <path d="M5 4h14M12 20V8m-5 5l5-5 5 5"/>
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="sla-reorder-quick-btn"
                            onClick={e => {
                              triggerHaptic('light');
                              moveItem(idx, 'up', e);
                            }}
                            disabled={idx === 0}
                            title="Վերև"
                          >
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <polyline points="18 15 12 9 6 15"></polyline>
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="sla-reorder-quick-btn"
                            onClick={e => {
                              triggerHaptic('light');
                              moveItem(idx, 'down', e);
                            }}
                            disabled={idx === items.length - 1}
                            title="Ներքև"
                          >
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <polyline points="6 9 12 15 18 9"></polyline>
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="sla-reorder-quick-btn"
                            onClick={e => {
                              triggerHaptic('medium');
                              moveToExtremity(idx, 'bottom', e);
                            }}
                            disabled={idx === items.length - 1}
                            title="Ամենավերջ"
                          >
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <path d="M5 20h14M12 4v12m-5-5l5 5 5-5"/>
                            </svg>
                          </button>
                        </div>
                      ) : (
                        <div className="sla-item-actions" onClick={e => e.stopPropagation()}>
                          <div className="sla-reorder-pair">
                            <button
                              type="button"
                              className="sla-reorder-btn sla-reorder-btn--up"
                              onClick={e => {
                                triggerHaptic('light');
                                moveItem(idx, 'up', e);
                              }}
                              disabled={idx === 0}
                              title="Վերև"
                              aria-label="Վերև"
                            >
                              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4">
                                <polyline points="18 15 12 9 6 15"></polyline>
                              </svg>
                            </button>
                            <button
                              type="button"
                              className="sla-reorder-btn sla-reorder-btn--down"
                              onClick={e => {
                                triggerHaptic('light');
                                moveItem(idx, 'down', e);
                              }}
                              disabled={idx === items.length - 1}
                              title="Ներքև"
                              aria-label="Ներքև"
                            >
                              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4">
                                <polyline points="6 9 12 15 18 9"></polyline>
                              </svg>
                            </button>
                          </div>
                          <button
                            type="button"
                            className="sla-icon-action-btn"
                            onClick={e => {
                              triggerHaptic('light');
                              openItemEdit(item, e);
                            }}
                            title="Խմբագրել երգը"
                            aria-label="Խմբագրել երգը"
                          >
                            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M12 20h9"></path>
                              <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="sla-icon-action-btn sla-icon-action-btn--delete"
                            onClick={e => {
                              triggerHaptic('warning');
                              removeItem(item.id, e);
                            }}
                            title="Հեռացնել"
                            aria-label="Հեռացնել"
                          >
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2">
                              <line x1="18" y1="6" x2="6" y2="18"></line>
                              <line x1="6" y1="6" x2="18" y2="18"></line>
                            </svg>
                          </button>
                        </div>
                      )
                    )}
                  </div>

                  {activeKeyPickerItemId === item.id && (
                    <div className="sla-quick-key-popover animate-fade-in" onClick={e => e.stopPropagation()}>
                      <div className="sla-quick-key-header">
                        <span className="sla-quick-key-title">⚡ Արագ փոխել տոնայնությունը</span>
                        <button
                          type="button"
                          className="sla-quick-key-close"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveKeyPickerItemId(null);
                          }}
                        >
                          ✕
                        </button>
                      </div>
                      <div className="sla-quick-key-grid">
                        <button
                          type="button"
                          className={`sla-key-btn sla-key-btn--orig ${!item.target_key ? 'active' : ''}`}
                          onClick={(e) => handleQuickKeyChange(item, 'ORIGINAL', e)}
                        >
                          Բնօրինակ {item.song_key ? `(${item.song_key})` : ''}
                        </button>
                        {STANDARD_KEYS.map(k => {
                          const isCurrent = (item.target_key === k || (!item.target_key && item.song_key === k));
                          return (
                            <button
                              key={k}
                              type="button"
                              className={`sla-key-btn ${isCurrent ? 'active' : ''}`}
                              onClick={(e) => handleQuickKeyChange(item, k, e)}
                            >
                              {k}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {(() => {
                    const nextSong = items.slice(idx + 1).find(i => i.item_type !== 'section');
                    const currentKey = item.target_key || item.song_key;
                    const nextKey = nextSong ? (nextSong.target_key || nextSong.song_key) : null;
                    const harmonicFlow = (currentKey && nextKey) ? getKeyTransitionInfo(currentKey, nextKey) : null;

                    if (!item.transition_type && !harmonicFlow) return null;
                    return (
                      <div className="sla-transition-wrap" style={{ display: 'flex', gap: '6px', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', margin: '4px 0 6px' }}>
                        {item.transition_type && (
                          <span className="sla-transition-chip">
                            {item.transition_type === 'crossfade'
                              ? 'Սահուն անցում (Crossfade)'
                              : item.transition_type === 'stop'
                              ? 'Դադար (Stop)'
                              : 'Խոսք / Աղոթք (Talk)'}
                          </span>
                        )}
                        {harmonicFlow && (
                          <span
                            className="sla-transition-chip"
                            style={{
                              background: harmonicFlow.isSmooth ? 'rgba(46, 204, 113, 0.14)' : 'rgba(255, 255, 255, 0.06)',
                              color: harmonicFlow.isSmooth ? '#2ecc71' : '#8fa0b5',
                              border: `1px solid ${harmonicFlow.isSmooth ? 'rgba(46, 204, 113, 0.35)' : 'rgba(255, 255, 255, 0.12)'}`,
                              fontSize: '0.72rem',
                              padding: '2px 8px',
                              borderRadius: '10px',
                              fontWeight: 500
                            }}
                            title={`Անցում ${currentKey} → ${nextKey}`}
                          >
                            {harmonicFlow.label}
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </React.Fragment>
              );
            });
          })()
        )}
      </div>

      {/* ══════════════════════════════════════════════════════════
          PORTALED MODALS & DRAWERS
          ══════════════════════════════════════════════════════════ */}

      {/* 1. Quick Song Search Drawer */}
      {isQuickDrawerOpen && createPortal(
        <div className="sla-modal-overlay" onClick={() => setIsQuickDrawerOpen(false)}>
          <div className="sla-sheet sla-sheet--song-search" onClick={e => e.stopPropagation()}>
            <div className="sla-sheet-header">
              <h3>Ավելացնել երգ</h3>
              <button type="button" className="sla-sheet-close" onClick={() => setIsQuickDrawerOpen(false)}>✕</button>
            </div>
            <div className="sla-sheet-body">
              <div className="sla-drawer-search-wrap">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="11" cy="11" r="8"></circle>
                  <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                </svg>
                <input
                  type="text"
                  className="sla-drawer-search-input"
                  placeholder="Որոնել երգ..."
                  value={quickQuery}
                  onChange={e => setQuickQuery(e.target.value)}
                />
                {quickQuery && (
                  <button type="button" className="sla-drawer-search-clear" onClick={() => setQuickQuery('')}>
                    ✕
                  </button>
                )}
              </div>

              <div className="sla-drawer-list">
                {quickLoading ? (
                  <div style={{ textAlign: 'center', padding: '30px', color: '#8fa0b5' }}>
                    Որոնվում է...
                  </div>
                ) : quickResults.length > 0 ? (
                  quickResults.map((song, sIdx) => {
                    const isAdded = Boolean(addedIds[song.id]);
                    const isSelected = selectedSongIds.has(song.id);
                    return (
                      <div
                        key={song.id}
                        className={`sla-drawer-item ${isSelected ? 'is-selected' : ''}`}
                        onClick={() => toggleSongSelection(song.id)}
                      >
                        <div className="sla-drawer-item-left">
                          <div className={`sla-drawer-checkbox ${isSelected ? 'checked' : ''}`} aria-hidden="true">
                            {isSelected ? '✓' : ''}
                          </div>
                          <div
                            className="sla-song-cover"
                            style={{
                              width: '38px',
                              height: '38px',
                              fontSize: '0.95rem',
                              ...getSongCoverStyle(song.id || sIdx, song.title || song.song_key || '')
                            }}
                          >
                            {song.title?.charAt(0)?.toUpperCase()}
                          </div>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="sla-drawer-item-title">
                              {getLocalizedTitle(song, language)}
                            </div>
                            <div className="sla-drawer-item-sub">
                              {song.artist || t('songs.unknownArtist')}
                              {song.song_key && ` • ${song.song_key}`}
                              {song.bpm ? ` • ${song.bpm} BPM` : ''}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          className={`sla-drawer-add-btn ${isAdded ? 'is-added' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAddSong(song.id, song.song_key);
                          }}
                        >
                          {isAdded ? '✓ Ավելացված է' : '+ Ավելացնել'}
                        </button>
                      </div>
                    );
                  })
                ) : (
                  <div style={{ textAlign: 'center', padding: '30px', color: '#8fa0b5' }}>
                    {quickQuery.trim() ? 'Երգեր չեն գտնվել' : 'Սկսեք մուտքագրել երգի անվանումը'}
                  </div>
                )}
              </div>
            </div>
            <div className="sla-sheet-footer" style={{ display: 'flex', gap: '8px' }}>
              {selectedSongIds.size > 0 ? (
                <>
                  <button
                    type="button"
                    className="sla-btn-ghost"
                    onClick={() => setSelectedSongIds(new Set())}
                  >
                    Մաքրել ({selectedSongIds.size})
                  </button>
                  <button
                    type="button"
                    className="sla-btn-primary"
                    onClick={handleBatchAddSongs}
                    disabled={isBatchAdding}
                    style={{ flex: 1 }}
                  >
                    {isBatchAdding ? 'Ավելացվում են...' : `+ Ավելացնել ընտրվածները (${selectedSongIds.size})`}
                  </button>
                </>
              ) : (
                <button type="button" className="sla-btn-primary" onClick={() => setIsQuickDrawerOpen(false)} style={{ width: '100%' }}>
                  Ավարտել
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 2. In-App Add Section Modal */}
      {isAddSectionOpen && createPortal(
        <div className="sla-modal-overlay" onClick={() => setIsAddSectionOpen(false)}>
          <div className="sla-sheet" onClick={e => e.stopPropagation()}>
            <div className="sla-sheet-header">
              <h3>Ավելացնել Բաժին</h3>
              <button type="button" className="sla-sheet-close" onClick={() => setIsAddSectionOpen(false)}>✕</button>
            </div>
            <div className="sla-sheet-body">
              <div className="sla-form-group">
                <label className="sla-form-label">Բաժնի անվանումը</label>
                <input
                  type="text"
                  className="sla-input"
                  placeholder="Օր.՝ Երկրպագություն, Քարոզ..."
                  value={sectionTitle}
                  onChange={e => setSectionTitle(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="sla-preset-title">Արագ ընտրություն (մեկ հպումով)</div>
              <div className="sla-presets-grid">
                {SECTION_PRESETS.map(preset => (
                  <button
                    key={preset}
                    type="button"
                    className="sla-preset-tag"
                    onClick={() => {
                      setSectionTitle(preset);
                      handleCreateSection(preset);
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
            <div className="sla-sheet-footer">
              <button type="button" className="sla-btn-ghost" onClick={() => setIsAddSectionOpen(false)}>
                Չեղարկել
              </button>
              <button
                type="button"
                className="sla-btn-primary"
                disabled={!sectionTitle.trim() || sectionSaving}
                onClick={() => handleCreateSection(sectionTitle)}
              >
                {sectionSaving ? 'Ավելացվում է...' : 'Ավելացնել'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 3. Team Modal */}
      {isTeamModalOpen && createPortal(
        <div className="sla-modal-overlay" onClick={() => setIsTeamModalOpen(false)}>
          <div className="sla-sheet" onClick={e => e.stopPropagation()}>
            <div className="sla-sheet-header">
              <h3>Երգացանկի Թիմ</h3>
              <button type="button" className="sla-sheet-close" onClick={() => setIsTeamModalOpen(false)}>✕</button>
            </div>
            <div className="sla-sheet-body">
              {/* User search bar */}
              <form onSubmit={handleUserSearch} className="sla-team-search-bar" style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
                <div style={{ position: 'relative', flex: 1 }}>
                  <input
                    type="text"
                    className="sla-input"
                    placeholder="Փնտրել մասնակից..."
                    value={userSearchQuery}
                    onChange={e => setUserSearchQuery(e.target.value)}
                    style={{ width: '100%', paddingRight: userSearchQuery ? '32px' : '12px' }}
                  />
                  {userSearchQuery && (
                    <button
                      type="button"
                      onClick={() => { setUserSearchQuery(''); setUserSearchResults([]); }}
                      style={{
                        position: 'absolute',
                        right: '8px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'transparent',
                        border: 'none',
                        color: 'rgba(255,255,255,0.5)',
                        fontSize: '16px',
                        cursor: 'pointer',
                        padding: '4px'
                      }}
                    >
                      ✕
                    </button>
                  )}
                </div>
                <button type="submit" className="sla-btn-ghost" style={{ padding: '0 16px', flexShrink: 0 }}>
                  {userSearching ? '...' : 'Որոնել'}
                </button>
              </form>

              {/* Search Results (if typing) */}
              {userSearchQuery.trim().length > 0 ? (
                <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: '14px', padding: '10px', marginBottom: '16px' }}>
                  <div style={{ fontSize: '0.78rem', color: '#8fa0b5', padding: '2px 4px 8px' }}>
                    {userSearching ? 'Որոնվում է...' : `Որոնման արդյունքներ (${userSearchResults.length})`}
                  </div>
                  {userSearchResults.length === 0 && !userSearching ? (
                    <div style={{ textAlign: 'center', padding: '14px', color: 'rgba(255,255,255,0.4)', fontSize: '0.85rem' }}>
                      Օգտատեր չգտնվեց
                    </div>
                  ) : (
                    userSearchResults.map(u => {
                      const uid = Number(u.id || 0);
                      const isAdded = team.some(tItem => Number(tItem.user_id) === uid);
                      return (
                        <div key={uid} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 4px', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div className="sla-team-avatar" style={{ width: '32px', height: '32px', fontSize: '13px' }}>
                              {(u.name || u.username || '?').charAt(0).toUpperCase()}
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                              <span style={{ color: '#fff', fontWeight: 600, fontSize: '0.9rem' }}>{u.name || u.username}</span>
                              {u.username && u.name !== u.username && (
                                <span style={{ color: 'rgba(255,255,255,0.45)', fontSize: '0.75rem' }}>@{u.username}</span>
                              )}
                            </div>
                          </div>
                          {isAdded ? (
                            <span style={{ color: '#00d4ff', fontSize: '0.8rem', fontWeight: 600, padding: '4px 8px' }}>
                              ✓ Ավելացված է
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="sla-btn-ghost"
                              style={{ height: '32px', padding: '0 12px', fontSize: '0.8rem', color: '#00d4ff', borderColor: 'rgba(0, 212, 255, 0.4)' }}
                              onClick={() => addTeamMember(u)}
                            >
                              + Ավելացնել
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              ) : (
                /* Friends List when search query is empty */
                friendsList.length > 0 && (
                  <div style={{ background: 'rgba(255,255,255,0.04)', borderRadius: '14px', padding: '10px', marginBottom: '16px' }}>
                    <div style={{ fontSize: '0.78rem', color: '#8fa0b5', padding: '2px 4px 8px', display: 'flex', justifyContent: 'space-between' }}>
                      <span>Ընկերներ ({friendsList.length})</span>
                      <span style={{ fontSize: '0.72rem', opacity: 0.7 }}>Արագ ավելացում</span>
                    </div>
                    <div style={{ maxHeight: '180px', overflowY: 'auto' }}>
                      {friendsList.map(f => {
                        const fid = Number(f.friend_id || f.id || 0);
                        const isAdded = team.some(tItem => Number(tItem.user_id) === fid);
                        return (
                          <div key={fid} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 4px', borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <div className="sla-team-avatar" style={{ width: '28px', height: '28px', fontSize: '12px' }}>
                                {(f.name || f.username || '?').charAt(0).toUpperCase()}
                              </div>
                              <span style={{ color: '#fff', fontSize: '0.86rem', fontWeight: 500 }}>{f.name || f.username}</span>
                            </div>
                            {isAdded ? (
                              <span style={{ color: '#00d4ff', fontSize: '0.76rem', fontWeight: 600 }}>✓ Ավելացված է</span>
                            ) : (
                              <button
                                type="button"
                                className="sla-btn-ghost"
                                style={{ height: '28px', padding: '0 10px', fontSize: '0.76rem', color: '#00d4ff' }}
                                onClick={() => addTeamMember(f)}
                              >
                                + Ավելացնել
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )
              )}

              {/* Current team */}
              <div style={{ fontSize: '0.84rem', fontWeight: 600, color: '#8fa0b5', marginBottom: '10px' }}>
                Ներկայիս անդամները ({team.length})
              </div>

              {team.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '24px', color: '#68778d' }}>
                  Դեռևս ոչ մի մասնակից ավելացված չէ: Որոնեք և նշանակեք թիմի անդամներին:
                </div>
              ) : (
                team.map(tMember => {
                  const isCustom = customRoleIds.has(tMember.user_id) || (Boolean(tMember.role_name) && !TEAM_ROLES.includes(tMember.role_name));
                  return (
                    <div key={tMember.user_id} className="sla-team-member-card">
                      <div className="sla-team-avatar">
                        {tMember.user_name?.charAt(0)?.toUpperCase() || '👤'}
                      </div>
                      <span className="sla-team-name">{tMember.user_name}</span>

                      {isCustom ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: 1, minWidth: 0 }}>
                          <input
                            type="text"
                            className="sla-input"
                            style={{ height: '34px', padding: '0 10px', fontSize: '0.84rem', flex: 1, minWidth: '90px' }}
                            placeholder="Գրեք դերը / գործիքը..."
                            value={tMember.role_name || ''}
                            autoFocus
                            onChange={e => updateTeamRole(tMember.user_id, e.target.value)}
                          />
                          <button
                            type="button"
                            className="sla-btn-ghost"
                            style={{ height: '34px', padding: '0 8px', fontSize: '0.74rem', flexShrink: 0, color: '#8fa0b5' }}
                            title="Ընտրել ցանկից"
                            onClick={() => {
                              setCustomRoleIds(prev => {
                                const next = new Set(prev);
                                next.delete(tMember.user_id);
                                return next;
                              });
                              if (!TEAM_ROLES.includes(tMember.role_name)) {
                                updateTeamRole(tMember.user_id, 'Վոկալ');
                              }
                            }}
                          >
                            Ցանկ
                          </button>
                        </div>
                      ) : (
                        <select
                          className="sla-team-role-select"
                          value={tMember.role_name}
                          onChange={e => {
                            if (e.target.value === '__custom__') {
                              setCustomRoleIds(prev => new Set([...prev, tMember.user_id]));
                              updateTeamRole(tMember.user_id, '');
                            } else {
                              updateTeamRole(tMember.user_id, e.target.value);
                            }
                          }}
                        >
                          {TEAM_ROLES.map(role => (
                            <option key={role} value={role}>{role}</option>
                          ))}
                          <option value="__custom__">✏️ Այլ (գրել ձեռքով...)</option>
                        </select>
                      )}

                      <button
                        type="button"
                        className="sla-icon-action-btn sla-icon-action-btn--delete"
                        onClick={() => removeTeamMember(tMember.user_id)}
                        title="Հեռացնել"
                      >
                        ✕
                      </button>
                    </div>
                  );
                })
              )}

              {teamChatId ? (
                <div style={{
                  marginTop: '14px',
                  padding: '10px 14px',
                  background: 'rgba(0, 212, 255, 0.08)',
                  border: '1px solid rgba(0, 212, 255, 0.25)',
                  borderRadius: '12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '1.2rem' }}>💬</span>
                    <div>
                      <div style={{ color: '#fff', fontSize: '0.86rem', fontWeight: 600 }}>Թիմային Չաթ</div>
                      <div style={{ color: 'rgba(255,255,255,0.6)', fontSize: '0.74rem' }}>Խմբային քննարկում թիմի հետ</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="sla-btn-ghost"
                    style={{
                      color: '#00d4ff',
                      borderColor: 'rgba(0,212,255,0.4)',
                      padding: '5px 12px',
                      fontSize: '0.8rem',
                      height: '32px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px'
                    }}
                    onClick={() => {
                      setIsTeamModalOpen(false);
                      navigate(`/chat/${teamChatId}`);
                    }}
                  >
                    Բացել չաթը ➔
                  </button>
                </div>
              ) : null}

              <div style={{ fontSize: '0.78rem', color: '#718096', marginTop: '12px', lineHeight: 1.4 }}>
                💡 Թիմի համար ավտոմատ ստեղծվում է խմբային չաթ, որտեղ բոլոր անդամները կստանան երգացանկը:
              </div>
            </div>
            <div className="sla-sheet-footer">
              <button type="button" className="sla-btn-ghost" onClick={() => setIsTeamModalOpen(false)}>
                Չեղարկել
              </button>
              <button
                type="button"
                className="sla-btn-primary"
                disabled={teamSaving}
                onClick={handleSaveTeam}
              >
                {teamSaving ? 'Պահպանվում է...' : 'Պահպանել թիմը'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 4. Share Modal */}
      {isShareModalOpen && createPortal(
        <div className="sla-modal-overlay" onClick={() => setIsShareModalOpen(false)}>
          <div className="sla-sheet" onClick={e => e.stopPropagation()}>
            <div className="sla-sheet-header">
              <h3>Կիսվել երգացանկով</h3>
              <button type="button" className="sla-sheet-close" onClick={() => setIsShareModalOpen(false)}>✕</button>
            </div>
            <div className="sla-sheet-body">
              {/* Native Mobile Share Button */}
              {navigator.share && (
                <button type="button" className="sla-share-native-btn" onClick={handleNativeShare}>
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"></path>
                    <polyline points="16 6 12 2 8 6"></polyline>
                    <line x1="12" y1="2" x2="12" y2="15"></line>
                  </svg>
                  <span>Կիսվել (WhatsApp, Telegram...)</span>
                </button>
              )}

              {/* Formatted Text Copy Button */}
              <button
                type="button"
                className="sla-share-native-btn"
                style={{ background: 'rgba(0, 212, 255, 0.12)', borderColor: 'rgba(0, 212, 255, 0.3)', color: '#00d4ff', marginBottom: '16px' }}
                onClick={() => {
                  copySetlistAsText();
                  setIsShareModalOpen(false);
                }}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
                <span>Պատճենել տեքստով (WhatsApp / Telegram)</span>
              </button>

              {/* Public Link Section */}
              <div style={{ marginBottom: '18px' }}>
                <div style={{ fontSize: '0.88rem', fontWeight: 600, color: '#fff', marginBottom: '4px' }}>
                  Հանրային հղում
                </div>
                <div style={{ fontSize: '0.78rem', color: '#8fa0b5', marginBottom: '8px' }}>
                  Այս հղումով ցանկացած մարդ կարող է դիտել երգացանկը:
                </div>
                {publicShareUrl ? (
                  <div className="sla-share-link-box">
                    <input
                      type="text"
                      className="sla-share-link-input"
                      readOnly
                      value={window.location.origin + publicShareUrl}
                      onClick={e => e.target.select()}
                    />
                    <button
                      type="button"
                      className="sla-btn-ghost"
                      style={{ padding: '0 14px', height: '40px', color: copySuccess ? '#2ecc71' : '#00d4ff' }}
                      onClick={handleCopyPublicLink}
                    >
                      {copySuccess ? '✓ Պատճենվեց' : 'Պատճենել'}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="sla-btn-ghost"
                    style={{ width: '100%', height: '42px', color: '#00d4ff' }}
                    onClick={handleGeneratePublicLink}
                    disabled={generatingLink}
                  >
                    {generatingLink ? 'Ստեղծվում է...' : 'Ստեղծել հանրային հղում'}
                  </button>
                )}
              </div>

              {/* Co-users / Collaborators Section */}
              {sharedUsers && sharedUsers.length > 0 && (
                <div style={{ marginTop: '16px', paddingTop: '16px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <span style={{ fontSize: '0.88rem', fontWeight: 600, color: '#fff' }}>
                      Համատեղ օգտագործողներ
                    </span>
                    <span style={{ fontSize: '0.75rem', color: '#8fa0b5' }}>
                      {sharedUsers.filter(u => u.status === 'active').length} մասնակից
                    </span>
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#8fa0b5', marginBottom: '10px', lineHeight: '1.3' }}>
                    {isOwner
                      ? 'Հղումով միացածները լռելյայն դիտող են։ Սեղմեք՝ խմբագրում թույլատրելու համար։'
                      : 'Երգացանկի համատեղ օգտագործողներ'}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '160px', overflowY: 'auto' }}>
                    {sharedUsers.filter(u => u.status === 'active').map(u => (
                      <div
                        key={u.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '8px 10px',
                          background: 'rgba(255,255,255,0.04)',
                          borderRadius: '10px',
                          gap: '8px'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                          <div style={{ width: '28px', height: '28px', borderRadius: '50%', background: 'rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px', fontWeight: 700, flexShrink: 0 }}>
                            {u.grantee_name ? u.grantee_name.charAt(0).toUpperCase() : '👤'}
                          </div>
                          <div style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            <div style={{ fontSize: '0.82rem', color: '#fff', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {u.grantee_name || u.email}
                            </div>
                            {u.grantee_name && u.email && (
                              <div style={{ fontSize: '0.7rem', color: '#8fa0b5', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {u.email}
                              </div>
                            )}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                          {isOwner ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleUserPermission(u.grantee_user_id, u.can_edit, u.id)}
                                style={{
                                  border: u.can_edit ? '1px solid rgba(46,204,113,0.4)' : '1px solid rgba(255,255,255,0.15)',
                                  background: u.can_edit ? 'rgba(46,204,113,0.18)' : 'rgba(255,255,255,0.06)',
                                  color: u.can_edit ? '#2ecc71' : '#8fa0b5',
                                  borderRadius: '6px',
                                  padding: '4px 8px',
                                  fontSize: '0.74rem',
                                  fontWeight: 600,
                                  cursor: 'pointer'
                                }}
                                title={u.can_edit ? 'Սեղմեք՝ դարձնելու դիտող' : 'Սեղմեք՝ թույլատրելու խմբագրել'}
                              >
                                {u.can_edit ? '✓ Խմբագրող' : '👁 Դիտող'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRevokeUserAccess(u.id, u.grantee_user_id, u.grantee_name || u.email)}
                                style={{
                                  border: '1px solid rgba(255, 71, 87, 0.35)',
                                  background: 'rgba(255, 71, 87, 0.12)',
                                  color: '#ff4757',
                                  fontSize: '0.74rem',
                                  fontWeight: 600,
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  cursor: 'pointer'
                                }}
                                title="Հեռացնել համատեղ օգտագործողների ցանկից"
                              >
                                🗑 {t('common.remove', 'Հեռացնել')}
                              </button>
                            </>
                          ) : (
                            <span
                              style={{
                                padding: '3px 8px',
                                borderRadius: '6px',
                                background: u.can_edit ? 'rgba(46,204,113,0.15)' : 'rgba(255,255,255,0.06)',
                                color: u.can_edit ? '#2ecc71' : '#8fa0b5',
                                fontSize: '0.74rem'
                              }}
                            >
                              {u.can_edit ? 'Խմբագրող' : 'Դիտող'}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                    {sharedUsers.filter(u => u.status === 'active').length === 0 && (
                      <div style={{ fontSize: '0.8rem', color: '#68778d' }}>Դեռ ոչ ոք չի միացել</div>
                    )}
                  </div>
                </div>
              )}

              {/* Chat sharing */}
              <div style={{ marginTop: '16px', paddingTop: '16px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                  <span style={{ fontSize: '0.88rem', fontWeight: 600, color: '#fff' }}>
                    {language === 'am' ? 'Ուղարկել չաթով' : language === 'ru' ? 'Отправить в чат' : 'Send to chat'}
                  </span>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', color: '#8fa0b5', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={shareAsEditable}
                      onChange={e => setShareAsEditable(e.target.checked)}
                      style={{ accentColor: '#00d4ff' }}
                    />
                    {language === 'am' ? 'Թույլատրել խմբագրել' : language === 'ru' ? 'Разрешить редактировать' : 'Allow editing'}
                  </label>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
                  {/* Search input */}
                  <div style={{ position: 'relative' }}>
                    <input
                      type="text"
                      value={shareSearchQuery}
                      onChange={(e) => setShareSearchQuery(e.target.value)}
                      placeholder={
                        language === 'am'
                          ? 'Որոնել չաթեր կամ ընկերներ...'
                          : language === 'ru'
                          ? 'Поиск чатов или друзей...'
                          : 'Search chats or friends...'
                      }
                      style={{
                        width: '100%',
                        background: 'rgba(255,255,255,0.08)',
                        border: '1px solid rgba(0, 212, 255, 0.35)',
                        borderRadius: '10px',
                        padding: '9px 36px 9px 12px',
                        color: '#fff',
                        fontSize: '0.84rem',
                        outline: 'none',
                        boxSizing: 'border-box'
                      }}
                    />
                    {shareSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setShareSearchQuery('')}
                        style={{
                          position: 'absolute',
                          right: '8px',
                          top: '50%',
                          transform: 'translateY(-50%)',
                          background: 'transparent',
                          border: 'none',
                          color: '#8fa0b5',
                          fontSize: '14px',
                          cursor: 'pointer',
                          padding: '4px'
                        }}
                        aria-label="Clear"
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  {/* Optional message input */}
                  <input
                    type="text"
                    value={shareMessage}
                    onChange={(e) => setShareMessage(e.target.value)}
                    placeholder={
                      language === 'am'
                        ? 'Հաղորդագրություն (ըստ ցանկության)...'
                        : language === 'ru'
                        ? 'Сообщение (необязательно)...'
                        : 'Message (optional)...'
                    }
                    style={{
                      width: '100%',
                      background: 'rgba(255,255,255,0.05)',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      padding: '8px 12px',
                      color: '#fff',
                      fontSize: '0.84rem',
                      outline: 'none',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '200px', overflowY: 'auto' }}>
                  {shareLoading ? (
                    <div style={{ textAlign: 'center', padding: '16px', color: '#8fa0b5' }}>
                      {language === 'am' ? 'Բեռնվում է...' : language === 'ru' ? 'Загрузка...' : 'Loading...'}
                    </div>
                  ) : shareRecipients.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '16px', color: '#68778d', fontSize: '0.84rem' }}>
                      {shareSearchQuery
                        ? (language === 'am' ? 'Արդյունքներ չեն գտնվել' : language === 'ru' ? 'Ничего не найдено' : 'No results found')
                        : (language === 'am' ? 'Չաթեր կամ ընկերներ չկան' : language === 'ru' ? 'Нет чатов или друзей' : 'No chats or friends found')}
                    </div>
                  ) : (
                    shareRecipients.map(item => {
                      const isSending = sharingChatId === item.chatId || sharingChatId === `user_${item.userId}`;
                      return (
                        <div
                          key={item.key}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                            padding: '10px 12px',
                            background: 'rgba(255,255,255,0.04)',
                            borderRadius: '12px',
                            cursor: sharingChatId ? 'not-allowed' : 'pointer'
                          }}
                          onClick={() => !sharingChatId && handleShareToRecipient(item)}
                        >
                          <div style={{ width: '34px', height: '34px', borderRadius: '50%', background: 'rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, flexShrink: 0 }}>
                            {item.avatar}
                          </div>
                          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                            <span style={{ fontSize: '0.88rem', color: '#fff', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {item.title}
                            </span>
                            {item.subTitle && (
                              <span style={{ fontSize: '0.74rem', color: '#8fa0b5', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {item.subTitle}
                              </span>
                            )}
                          </div>
                          <span style={{ fontSize: '0.76rem', color: '#00d4ff', fontWeight: 600, flexShrink: 0 }}>
                            {isSending ? '...' : (language === 'am' ? 'Ուղարկել ➔' : language === 'ru' ? 'Отправить ➔' : 'Send ➔')}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
            <div className="sla-sheet-footer">
              <button type="button" className="sla-btn-primary" onClick={() => setIsShareModalOpen(false)}>
                Փակել
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 5. Item Edit Modal */}
      {editingItem && createPortal(
        <div className="sla-modal-overlay" onClick={() => setEditingItem(null)}>
          <div className="sla-sheet" onClick={e => e.stopPropagation()}>
            <div className="sla-sheet-header">
              <h3>{editingItem.item_type === 'section' ? 'Խմբագրել բաժինը' : 'Խմբագրել երգը'}</h3>
              <button type="button" className="sla-sheet-close" onClick={() => setEditingItem(null)}>✕</button>
            </div>
            <form onSubmit={handleItemEditSubmit}>
              <div className="sla-sheet-body">
                {editingItem.item_type === 'section' ? (
                  <div className="sla-form-group">
                    <label className="sla-form-label">Բաժնի անվանում</label>
                    <input
                      type="text"
                      className="sla-input"
                      value={itemForm.title}
                      onChange={e => setItemForm({ ...itemForm, title: e.target.value })}
                      required
                    />
                  </div>
                ) : (
                  <>
                    <div className="sla-form-group">
                      <label className="sla-form-label">Տոնայնություն (Target Key)</label>
                      <input
                        type="text"
                        className="sla-input"
                        placeholder="Օր.՝ G, Em, Bb"
                        value={itemForm.target_key}
                        onChange={e => setItemForm({ ...itemForm, target_key: e.target.value })}
                      />
                    </div>
                    <div className="sla-form-group">
                      <label className="sla-form-label">BPM (տեմպ)</label>
                      <input
                        type="number"
                        className="sla-input"
                        placeholder="Օր.՝ 120"
                        value={itemForm.bpm}
                        onChange={e => setItemForm({ ...itemForm, bpm: e.target.value })}
                      />
                    </div>
                    <div className="sla-form-group">
                      <label className="sla-form-label">Կապո (Capo)</label>
                      <input
                        type="text"
                        className="sla-input"
                        placeholder="Օր.՝ 2"
                        value={itemForm.capo}
                        onChange={e => setItemForm({ ...itemForm, capo: e.target.value })}
                      />
                    </div>
                    <div className="sla-form-group">
                      <label className="sla-form-label">Անցում հաջորդին (Transition)</label>
                      <select
                        className="sla-select"
                        value={itemForm.transition_type}
                        onChange={e => setItemForm({ ...itemForm, transition_type: e.target.value })}
                      >
                        <option value="">(Առանց նշումի)</option>
                        <option value="crossfade">🔄 Սահուն անցում (Crossfade)</option>
                        <option value="stop">🛑 Դադար (Stop)</option>
                        <option value="talk">💬 Խոսք / Աղոթք (Talk/Pray)</option>
                      </select>
                    </div>
                  </>
                )}

                <div className="sla-form-group">
                  <label className="sla-form-label">Տևողություն (րոպե)</label>
                  <input
                    type="number"
                    className="sla-input"
                    placeholder="Օր.՝ 4"
                    value={itemForm.duration}
                    onChange={e => setItemForm({ ...itemForm, duration: e.target.value })}
                    min="0"
                  />
                </div>

                <div className="sla-form-group">
                  <label className="sla-form-label">Նշումներ (Notes)</label>
                  <textarea
                    className="sla-textarea"
                    rows="3"
                    placeholder="Նշումներ թիմի համար..."
                    value={itemForm.notes}
                    onChange={e => setItemForm({ ...itemForm, notes: e.target.value })}
                  />
                </div>
              </div>

              <div className="sla-sheet-footer">
                <button type="button" className="sla-btn-ghost" onClick={() => setEditingItem(null)}>
                  Չեղարկել
                </button>
                <button type="submit" className="sla-btn-primary">
                  Պահպանել
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* 6. Edit Setlist Settings Modal */}
      {isEditingSettings && createPortal(
        <div className="sla-modal-overlay" onClick={closeEditSettings}>
          <div className="sla-sheet" onClick={e => e.stopPropagation()}>
            <div className="sla-sheet-header">
              <h3>Խմբագրել երգացանկը</h3>
              <button type="button" className="sla-sheet-close" onClick={closeEditSettings}>✕</button>
            </div>
            <form onSubmit={handleEditSubmit}>
              <div className="sla-sheet-body">
                <div className="sla-form-group">
                  <label className="sla-form-label">{t('setlists.nameField', 'Անվանում')}</label>
                  <input
                    type="text"
                    className="sla-input"
                    value={editName}
                    onChange={e => setEditName(e.target.value)}
                    required
                  />
                </div>

                <div className="sla-form-group">
                  <div className="sl-app-date-label-row">
                    <label className="sla-form-label">{t('setlists.dateField', 'Ծառայության ամսաթիվ')}</label>
                    <div className="sl-app-quick-date-group">
                      <button
                        type="button"
                        className="sl-app-quick-date-btn"
                        onClick={() => {
                          triggerHaptic('light');
                          setEditIsDateRange(false);
                          setEditDate(getNextSundayDate());
                          setEditDateEnd('');
                        }}
                      >
                        {language === 'am' ? 'Հաջորդ կիրակին' : language === 'ru' ? 'След. вск' : 'Next Sun'}
                      </button>
                      <button
                        type="button"
                        className="sl-app-quick-date-btn sl-app-quick-date-btn--weekend"
                        onClick={() => {
                          triggerHaptic('light');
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
                        triggerHaptic('light');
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
                        triggerHaptic('light');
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
                            className="sla-input"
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
                            className="sla-input"
                            value={editDateEnd}
                            min={editDate || undefined}
                            onChange={e => setEditDateEnd(e.target.value)}
                          />
                        </div>
                      </div>
                      {editDate && editDateEnd && editDateEnd !== editDate && (
                        <div className="sl-native-date-preview">
                          <span>📅</span>
                          <span>{formatSetlistDate(editDate, editDateEnd, true)}</span>
                        </div>
                      )}
                    </>
                  ) : (
                    <input
                      type="date"
                      className="sla-input"
                      value={editDate}
                      onChange={e => setEditDate(e.target.value)}
                    />
                  )}
                </div>

                <div className="sla-form-group">
                  <label className="sla-form-label">{t('setlists.descField', 'Նկարագրություն')}</label>
                  <textarea
                    className="sla-textarea"
                    rows="3"
                    value={editDesc}
                    onChange={e => setEditDesc(e.target.value)}
                    placeholder="Ծառայության նկարագրություն կամ թեմա..."
                  />
                </div>

                {canDelete && (
                  <button type="button" className="sla-btn-danger" onClick={handleDeleteSetlist}>
                    {t('setlists.deleteBtn', 'Ջնջել երգացանկը')}
                  </button>
                )}
              </div>

              <div className="sla-sheet-footer">
                <button type="button" className="sla-btn-ghost" onClick={closeEditSettings}>
                  Չեղարկել
                </button>
                <button type="submit" className="sla-btn-primary" disabled={editSaving}>
                  {editSaving ? 'Պահպանվում է...' : 'Պահպանել'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* 6.5 Co-Users & Saves Sheet Modal */}
      {isSavesModalOpen && createPortal(
        <div className="sla-modal-overlay" onClick={() => setIsSavesModalOpen(false)}>
          <div className="sla-sheet" onClick={e => e.stopPropagation()}>
            <div className="sla-sheet-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '18px' }}>🤝</span>
                <h3>{t('setlists.coUsersModalTitle', 'Համատեղ օգտագործողներ')}</h3>
              </div>
              <button type="button" className="sla-sheet-close" onClick={() => setIsSavesModalOpen(false)}>✕</button>
            </div>
            <div className="sla-sheet-body" style={{ padding: '16px' }}>
              <div style={{ marginBottom: '14px', fontSize: '12.5px', color: '#8fa0b5' }}>
                {t('setlists.coUsersModalSubtitle', 'Այս օգտատերերը միացել են կամ պահպանել են այս երգացանկը։ Դուք կարող եք տալ խմբագրման իրավունք կամ հեռացնել նրանց։')}
              </div>

              {(!allCoUsers || allCoUsers.length === 0) ? (
                <div style={{ textAlign: 'center', padding: '32px 16px', color: '#8fa0b5' }}>
                  <div style={{ fontSize: '32px', marginBottom: '8px' }}>👥</div>
                  <div>{t('setlists.coUsersEmpty', 'Դեռ ոչ մի համատեղ օգտագործող չկա։')}</div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '50vh', overflowY: 'auto' }}>
                  {allCoUsers.map((coUser, idx) => {
                    const initials = (coUser.user_name || 'U').charAt(0).toUpperCase();
                    return (
                      <div
                        key={coUser.id || coUser.user_id || idx}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '10px',
                          padding: '10px 12px',
                          borderRadius: '12px',
                          background: 'rgba(255, 255, 255, 0.05)',
                          border: '1px solid rgba(255, 255, 255, 0.08)'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                          <div style={{
                            width: '34px',
                            height: '34px',
                            borderRadius: '50%',
                            background: 'linear-gradient(135deg, #00d4ff, #0072ff)',
                            color: '#fff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 700,
                            fontSize: '13.5px',
                            flexShrink: 0
                          }}>
                            {initials}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: '13.5px', color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {coUser.user_name}
                            </div>
                            {coUser.user_email && (
                              <div style={{ fontSize: '11.5px', color: '#8fa0b5', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {coUser.user_email}
                              </div>
                            )}
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                          {isOwner ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleUserPermission(coUser.user_id, coUser.can_edit, coUser.id)}
                                style={{
                                  border: coUser.can_edit ? '1px solid rgba(46,204,113,0.4)' : '1px solid rgba(255,255,255,0.15)',
                                  background: coUser.can_edit ? 'rgba(46,204,113,0.18)' : 'rgba(255,255,255,0.06)',
                                  color: coUser.can_edit ? '#2ecc71' : '#8fa0b5',
                                  borderRadius: '6px',
                                  padding: '4px 8px',
                                  fontSize: '0.74rem',
                                  fontWeight: 600,
                                  cursor: 'pointer'
                                }}
                                title={coUser.can_edit ? 'Սեղմեք՝ դարձնելու դիտող' : 'Սեղմեք՝ թույլատրելու խմբագրել'}
                              >
                                {coUser.can_edit ? '✓ Խմբագրող' : '👁 Դիտող'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRevokeUserAccess(coUser.id, coUser.user_id, coUser.user_name || coUser.user_email, coUser.save_id)}
                                style={{
                                  border: '1px solid rgba(255, 71, 87, 0.35)',
                                  background: 'rgba(255, 71, 87, 0.12)',
                                  color: '#ff4757',
                                  fontSize: '0.74rem',
                                  fontWeight: 600,
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  cursor: 'pointer'
                                }}
                                title="Հեռացնել համատեղ օգտագործողների ցանկից"
                              >
                                🗑 {t('common.remove', 'Հեռացնել')}
                              </button>
                            </>
                          ) : (
                            <span
                              style={{
                                padding: '3px 8px',
                                borderRadius: '6px',
                                background: coUser.can_edit ? 'rgba(46,204,113,0.15)' : 'rgba(255,255,255,0.06)',
                                color: coUser.can_edit ? '#2ecc71' : '#8fa0b5',
                                fontSize: '0.74rem'
                              }}
                            >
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
          </div>
        </div>,
        document.body
      )}

      {/* 7. Print Studio */}
      <PrintStudio
        isOpen={isPrintOpen}
        onClose={() => setIsPrintOpen(false)}
        documents={printDocuments}
        documentTitle={setlistData.name}
        defaultShowChords
      />
    </div>
  );
}
