import { useEffect, useMemo, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { generateQrMatrix } from '../utils/qrSvg';
import { nativeShare, triggerHaptic } from '../utils/nativeFeatures';
import { Button as GlisseButton, SegmentedControl } from 'glisse';
import { ChurchFeedSkeleton } from './NativeSkeletons';
import './ChurchHubApp.css';

function toIsoDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function mapLegacyTab(param, hasJoin) {
  if (param === 'calendar' || param === 'rehearsals' || param === 'schedule') return 'schedule';
  if (param === 'directory' || param === 'pulse' || param === 'church' || hasJoin) return 'church';
  return 'feed';
}

export default function ChurchHubApp() {
  const { user } = useAuth();
  const { language } = useLanguage();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const joinParam = (searchParams.get('join') || '').trim().toUpperCase();

  const [activeTab, setActiveTab] = useState(() =>
    mapLegacyTab(searchParams.get('tab'), Boolean(joinParam)),
  );
  const [feedScope, setFeedScope] = useState(0); // 0 = global, >0 = church_id
  const [typeFilter, setTypeFilter] = useState('all'); // all | prayer | announcement | event

  const [posts, setPosts] = useState([]);
  const [loadingFeed, setLoadingFeed] = useState(true);

  // Unified Schedule (Rehearsals + Events + Collapsible Calendar)
  const [calendarItems, setCalendarItems] = useState([]);
  const [rehearsals, setRehearsals] = useState([]);
  const [loadingSchedule, setLoadingSchedule] = useState(false);
  const [showCalendarGrid, setShowCalendarGrid] = useState(false);
  const [calFilter, setCalFilter] = useState('all'); // all | rehearsal | event
  const [calCursor, setCalCursor] = useState(() => new Date());
  const [selectedCalDate, setSelectedCalDate] = useState(''); // '' = show all upcoming

  // Rehearsal modal
  const [showRehearsalModal, setShowRehearsalModal] = useState(false);
  const [rehTitle, setRehTitle] = useState('');
  const [rehDate, setRehDate] = useState(() => toIsoDate(new Date()));
  const [rehTime, setRehTime] = useState('18:00');
  const [rehLocation, setRehLocation] = useState('');
  const [rehRepeat, setRehRepeat] = useState(false);
  const [rehSetlistId, setRehSetlistId] = useState(0);
  const [rehNotes, setRehNotes] = useState('');
  const [userSetlists, setUserSetlists] = useState([]);
  const [submittingRehearsal, setSubmittingRehearsal] = useState(false);

  // Unified Church (My Church + Directory)
  const [churches, setChurches] = useState([]);
  const [churchQuery, setChurchQuery] = useState('');
  const [debouncedChurchQuery, setDebouncedChurchQuery] = useState('');
  const [loadingChurches, setLoadingChurches] = useState(false);
  const [memberships, setMemberships] = useState([]);
  const [members, setMembers] = useState([]);
  const [pendingMembers, setPendingMembers] = useState([]);
  const [selectedChurchId, setSelectedChurchId] = useState(0);

  // Edit Church modal (leaders)
  const [showEditChurch, setShowEditChurch] = useState(false);
  const [editChurchName, setEditChurchName] = useState('');
  const [editChurchCity, setEditChurchCity] = useState('');
  const [editChurchService, setEditChurchService] = useState('');
  const [editChurchDesc, setEditChurchDesc] = useState('');
  const [editChurchOpen, setEditChurchOpen] = useState(true);
  const [savingChurchEdit, setSavingChurchEdit] = useState(false);

  // Composer sheet
  const [showComposer, setShowComposer] = useState(false);
  const [postType, setPostType] = useState('prayer');
  const [postTitle, setPostTitle] = useState('');
  const [postBody, setPostBody] = useState('');
  const [postEventDate, setPostEventDate] = useState(() => toIsoDate(new Date()));
  const [postEventTime, setPostEventTime] = useState('11:00');
  const [postLocation, setPostLocation] = useState('');
  const [postAnon, setPostAnon] = useState(false);
  const [submittingPost, setSubmittingPost] = useState(false);

  // Create Church modal
  const [showCreateChurch, setShowCreateChurch] = useState(false);
  const [newChurchType, setNewChurchType] = useState('church');
  const [newChurchName, setNewChurchName] = useState('');
  const [newChurchCity, setNewChurchCity] = useState('');
  const [newChurchService, setNewChurchService] = useState('');
  const [newChurchDesc, setNewChurchDesc] = useState('');
  const [newChurchOpen, setNewChurchOpen] = useState(true);
  const [submittingChurch, setSubmittingChurch] = useState(false);

  // Invite & QR
  const [inviteCodeInput, setInviteCodeInput] = useState(joinParam);
  const [qrInviteTarget, setQrInviteTarget] = useState(null);
  const [toast, setToast] = useState('');

  const ui = useMemo(() => {
    if (language === 'ru') {
      return {
        title: 'Церковь',
        tabs: { feed: 'Лента', schedule: 'Расписание', church: 'Община' },
        global: 'Общая лента',
        types: { all: 'Все', prayer: 'Молитвы', announcement: 'Новости', event: 'События' },
        composeHint: 'Поделитесь молитвой или новостью...',
        newPost: 'Новая запись',
        pray: 'Молюсь',
        going: 'Приду',
        cant: 'Не смогу',
        scheduleReh: 'Новая репетиция',
        servicePlan: 'План служения',
        calendarBtn: 'Календарь',
        allUpcoming: 'Ближайшие',
        today: 'Сегодня',
        myChurch: 'Моя община',
        findChurches: 'Найти церковь или группу',
        searchPlaceholder: 'Поиск по названию или городу...',
        joinCodePlaceholder: 'Код приглашения',
        join: 'Вступить',
        joined: 'Участник',
        pending: 'На рассмотрении',
        createChurch: 'Создать',
        members: 'Участники',
        pendingReq: 'Заявки',
        copyCode: 'Копировать код',
        copied: 'Код скопирован',
        qrInvite: 'QR',
        openFeed: 'Лента',
        loginText: 'Войдите, чтобы публиковать, отмечать участие и вступать в общину.',
        login: 'Войти',
        deleteConfirm: 'Удалить эту запись?',
        emptyFeed: 'Пока нет записей. Станьте первым!',
        emptySchedule: 'Пока нет запланированных репетиций или событий.',
        emptyChurches: 'Общины не найдены.',
        publish: 'Опубликовать',
        save: 'Сохранить',
        close: 'Закрыть',
        delete: 'Удалить',
        error: 'Ошибка сети. Попробуйте снова.',
      };
    }
    if (language === 'en') {
      return {
        title: 'Church',
        tabs: { feed: 'Feed', schedule: 'Schedule', church: 'Church' },
        global: 'All Community',
        types: { all: 'All', prayer: 'Prayers', announcement: 'Updates', event: 'Events' },
        composeHint: 'Share a prayer request or update...',
        newPost: 'New Post',
        pray: 'Praying',
        going: 'Going',
        cant: "Can't go",
        scheduleReh: 'New Rehearsal',
        servicePlan: 'Service Plan',
        calendarBtn: 'Calendar',
        allUpcoming: 'Upcoming',
        today: 'Today',
        myChurch: 'My Church',
        findChurches: 'Discover Churches & Groups',
        searchPlaceholder: 'Search church or city...',
        joinCodePlaceholder: 'Invite code',
        join: 'Join',
        joined: 'Joined',
        pending: 'Pending',
        createChurch: 'Create',
        members: 'Members',
        pendingReq: 'Requests',
        copyCode: 'Copy code',
        copied: 'Code copied',
        qrInvite: 'QR',
        openFeed: 'Feed',
        loginText: 'Sign in to post updates, RSVP, and join a church group.',
        login: 'Sign In',
        deleteConfirm: 'Delete this item?',
        emptyFeed: 'No posts yet. Be the first to share!',
        emptySchedule: 'No upcoming rehearsals or events yet.',
        emptyChurches: 'No churches found.',
        publish: 'Publish',
        save: 'Save',
        close: 'Close',
        delete: 'Delete',
        error: 'Network error. Please try again.',
      };
    }
    return {
      title: 'Եկեղեցի',
      tabs: { feed: 'Հոսք', schedule: 'Գրաֆիկ', church: 'Համայնք' },
      global: 'Ընդհանուր',
      types: { all: 'Բոլորը', prayer: 'Աղոթքներ', announcement: 'Նորություններ', event: 'Միջոցառումներ' },
      composeHint: 'Կիսվեք աղոթքի խնդրանքով կամ նորությամբ...',
      newPost: 'Նոր գրառում',
      pray: 'Աղոթում եմ',
      going: 'Կգամ',
      cant: 'Չեմ կարող',
      scheduleReh: 'Նոր փորձ',
      servicePlan: 'Ծառայության պլան',
      calendarBtn: 'Օրացույց',
      allUpcoming: 'Առաջիկա',
      today: 'Այսօր',
      myChurch: 'Իմ համայնքը',
      findChurches: 'Գտնել եկեղեցի կամ խումբ',
      searchPlaceholder: 'Որոնել անունով կամ քաղաքով...',
      joinCodePlaceholder: 'Հրավերի կոդ',
      join: 'Միանալ',
      joined: 'Անդամ եք',
      pending: 'Սպասման մեջ',
      createChurch: 'Ստեղծել',
      members: 'Անդամներ',
      pendingReq: 'Հայտեր',
      copyCode: 'Պատճենել կոդը',
      copied: 'Կոդը պատճենվեց',
      qrInvite: 'QR',
      openFeed: 'Հոսք',
      loginText: 'Մուտք գործեք՝ գրառում անելու, փորձերին արձագանքելու և խմբին միանալու համար։',
      login: 'Մուտք',
      deleteConfirm: 'Ջնջե՞լ այս գրառումը։',
      emptyFeed: 'Գրառումներ դեռ չկան։ Եղեք առաջինը։',
      emptySchedule: 'Առաջիկա փորձեր կամ միջոցառումներ դեռ չկան։',
      emptyChurches: 'Եկեղեցիներ չեն գտնվել։',
      publish: 'Հրապարակել',
      save: 'Պահպանել',
      close: 'Փակել',
      delete: 'Ջնջել',
      error: 'Կապի սխալ։ Փորձեք կրկին։',
    };
  }, [language]);

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2400);
  }, []);

  const loadFeed = useCallback(async () => {
    setLoadingFeed(true);
    try {
      const res = await fetch(
        `/church_api.php?action=get_feed&church_id=${feedScope}&type=${encodeURIComponent(typeFilter)}`,
        { credentials: 'include' },
      );
      const data = await res.json();
      setPosts(data?.ok && Array.isArray(data.posts) ? data.posts : []);
    } catch {
      setPosts([]);
    }
    setLoadingFeed(false);
  }, [feedScope, typeFilter]);

  const loadSchedule = useCallback(async () => {
    setLoadingSchedule(true);
    try {
      const [calRes, rehRes] = await Promise.all([
        fetch(`/church_api.php?action=get_calendar&church_id=${feedScope}`, { credentials: 'include' }),
        fetch(`/church_api.php?action=list_rehearsals&church_id=${feedScope}`, { credentials: 'include' }),
      ]);
      const [calData, rehData] = await Promise.all([calRes.json(), rehRes.json()]);
      setCalendarItems(calData?.ok && Array.isArray(calData.items) ? calData.items : []);
      setRehearsals(rehData?.ok && Array.isArray(rehData.rehearsals) ? rehData.rehearsals : []);
    } catch {
      setCalendarItems([]);
      setRehearsals([]);
    }
    setLoadingSchedule(false);
  }, [feedScope]);

  const loadChurches = useCallback(async (q = '') => {
    setLoadingChurches(true);
    try {
      const res = await fetch(`/church_api.php?action=list_churches&q=${encodeURIComponent(q)}`, {
        credentials: 'include',
      });
      const data = await res.json();
      setChurches(data?.ok && Array.isArray(data.churches) ? data.churches : []);
    } catch {
      setChurches([]);
    }
    setLoadingChurches(false);
  }, []);

  const roleLabel = useCallback((role) => {
    const map = language === 'ru'
      ? { pastor: 'Пастор', leader: 'Лидер', worship_leader: 'Лидер прославления', member: 'Участник' }
      : language === 'en'
      ? { pastor: 'Pastor', leader: 'Leader', worship_leader: 'Worship Leader', member: 'Member' }
      : { pastor: 'Հովիվ', leader: 'Առաջնորդ', worship_leader: 'Փառաբանության առաջնորդ', member: 'Անդամ' };
    return map[role] || map.member;
  }, [language]);

  const ministryLabel = useCallback((ministry) => {
    if (!ministry) return '';
    const map = language === 'ru'
      ? { worship: 'Прославление', kids: 'Детское', prayer: 'Молитва', media: 'Медиа', hospitality: 'Гостеприимство' }
      : language === 'en'
      ? { worship: 'Worship', kids: 'Kids', prayer: 'Prayer', media: 'Media', hospitality: 'Hospitality' }
      : { worship: 'Փառաբանություն', kids: 'Մանկական', prayer: 'Աղոթք', media: 'Մեդիա', hospitality: 'Հյուրընկալություն' };
    return map[ministry] || ministry;
  }, [language]);

  const loadMyChurch = useCallback(async (targetChurchId = selectedChurchId) => {
    if (!user) {
      setMemberships([]);
      setMembers([]);
      setPendingMembers([]);
      return;
    }
    try {
      const qs = targetChurchId > 0 ? `&church_id=${targetChurchId}` : '';
      const res = await fetch(`/church_api.php?action=my_church${qs}`, { credentials: 'include' });
      const data = await res.json();
      if (data?.ok) {
        setMemberships(data.memberships || []);
        setMembers(data.members || []);
        setPendingMembers(data.pending || []);
      }
    } catch { /* ignore */ }
  }, [user, selectedChurchId]);

  useEffect(() => {
    loadFeed();
  }, [loadFeed]);

  useEffect(() => {
    loadMyChurch();
  }, [loadMyChurch]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedChurchQuery(churchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [churchQuery]);

  useEffect(() => {
    if (activeTab === 'schedule') loadSchedule();
    else if (activeTab === 'church') loadChurches(debouncedChurchQuery);
  }, [activeTab, debouncedChurchQuery, loadSchedule, loadChurches]);

  useEffect(() => {
    const handleNativeRefresh = (event) => {
      const path = event?.detail?.pathname;
      if (path && path !== '/church') return;
      loadFeed();
      loadMyChurch();
      if (activeTab === 'schedule') loadSchedule();
      if (activeTab === 'church') loadChurches(debouncedChurchQuery);
    };
    window.addEventListener('wp-native-refresh', handleNativeRefresh);
    return () => window.removeEventListener('wp-native-refresh', handleNativeRefresh);
  }, [activeTab, debouncedChurchQuery, loadFeed, loadMyChurch, loadSchedule, loadChurches]);

  useEffect(() => {
    if (!showRehearsalModal || !user) return;
    fetch('/setlists_api.php?action=get_setlists', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => setUserSetlists(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, [showRehearsalModal, user]);

  const approvedChurches = useMemo(
    () => memberships.filter((m) => m.my_status === 'approved'),
    [memberships],
  );

  const primaryChurch = useMemo(() => {
    if (selectedChurchId) {
      const found = memberships.find((m) => Number(m.id) === Number(selectedChurchId));
      if (found) return found;
    }
    return approvedChurches[0] || memberships[0] || null;
  }, [memberships, approvedChurches, selectedChurchId]);

  const isLeader = primaryChurch && ['pastor', 'leader'].includes(primaryChurch.my_role);

  const rehearsalOwnerMap = useMemo(() => {
    const map = new Map();
    rehearsals.forEach((r) => map.set(Number(r.id), Number(r.created_by)));
    return map;
  }, [rehearsals]);

  // Calendar grid (month)
  const calendarCells = useMemo(() => {
    const base = new Date(calCursor);
    const year = base.getFullYear();
    const month = base.getMonth();
    const first = new Date(year, month, 1);
    const startOffset = first.getDay() === 0 ? 6 : first.getDay() - 1;
    const start = new Date(year, month, 1 - startOffset);
    const cells = [];
    for (let i = 0; i < 42; i += 1) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      cells.push({ date: d, iso: toIsoDate(d), outside: d.getMonth() !== month });
    }
    return cells;
  }, [calCursor]);

  const filteredScheduleItems = useMemo(() => {
    const byKind = calendarItems.filter((i) => calFilter === 'all' || i.kind === calFilter);
    if (!selectedCalDate) return byKind;
    return byKind.filter((i) => i.date === selectedCalDate);
  }, [calendarItems, calFilter, selectedCalDate]);

  const qrMatrix = useMemo(() => {
    if (!qrInviteTarget?.invite_code) return null;
    const url = `${window.location.origin}/church?join=${qrInviteTarget.invite_code}`;
    return { url, matrix: generateQrMatrix(url) };
  }, [qrInviteTarget]);

  // Handlers
  const handleCopyCode = async (code) => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      triggerHaptic('Success');
      showToast(ui.copied);
    } catch {
      showToast(code);
    }
  };

  const handleCreatePost = async (e) => {
    e.preventDefault();
    if (!user) return navigate('/login?next=/church');
    if (postBody.trim().length < 3 || submittingPost) return;
    setSubmittingPost(true);
    try {
      const formattedEventDate =
        postType === 'event' && postEventDate
          ? `${postEventDate}${postEventTime ? ` ${postEventTime}` : ''}`
          : '';
      const res = await fetch('/church_api.php?action=create_post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          church_id: feedScope,
          type: postType,
          title: postTitle,
          body: postBody,
          event_date: formattedEventDate,
          location: postLocation,
          is_anonymous: postAnon,
        }),
      });
      const data = await res.json();
      if (data?.ok) {
        triggerHaptic('Success');
        setPostTitle('');
        setPostBody('');
        setPostLocation('');
        setPostAnon(false);
        setShowComposer(false);
        loadFeed();
        if (postType === 'event') loadSchedule();
        showToast(language === 'ru' ? 'Опубликовано' : language === 'en' ? 'Published' : 'Հրապարակվեց');
      } else {
        showToast(data?.error || ui.error);
      }
    } catch {
      showToast(ui.error);
    }
    setSubmittingPost(false);
  };

  const handleTogglePray = async (postId) => {
    if (!user) return navigate('/login?next=/church');
    triggerHaptic('Light');
    setPosts((prev) =>
      prev.map((p) => {
        if (p.id !== postId) return p;
        const nextPrayed = !p.has_prayed;
        return {
          ...p,
          has_prayed: nextPrayed,
          pray_count: Math.max(0, Number(p.pray_count || 0) + (nextPrayed ? 1 : -1)),
        };
      }),
    );
    try {
      const res = await fetch('/church_api.php?action=toggle_pray', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ post_id: postId }),
      });
      const data = await res.json();
      if (data?.ok) {
        setPosts((prev) =>
          prev.map((p) =>
            p.id === postId ? { ...p, has_prayed: data.has_prayed, pray_count: data.pray_count } : p,
          ),
        );
      }
    } catch { /* ignore */ }
  };

  const handleDeletePost = async (postId) => {
    if (!window.confirm(ui.deleteConfirm)) return;
    triggerHaptic('Medium');
    try {
      const res = await fetch('/church_api.php?action=delete_post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ post_id: postId }),
      });
      const data = await res.json();
      if (data?.ok) setPosts((prev) => prev.filter((p) => p.id !== postId));
      else showToast(data?.error || ui.error);
    } catch {
      showToast(ui.error);
    }
  };

  const handleRsvp = async (targetType, targetId, status) => {
    if (!user) return navigate('/login?next=/church');
    triggerHaptic('Light');
    try {
      const res = await fetch('/church_api.php?action=rsvp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ target_type: targetType, target_id: targetId, status }),
      });
      const data = await res.json();
      if (data?.ok) {
        const patch = (item) =>
          Number(item.id) === Number(targetId)
            ? {
                ...item,
                my_rsvp: data.my_rsvp,
                rsvp_going_count: data.rsvp_going_count,
                rsvp_cant_count: data.rsvp_cant_count,
              }
            : item;
        if (targetType === 'event') setPosts((prev) => prev.map((p) => (p.type === 'event' ? patch(p) : p)));
        setCalendarItems((prev) => prev.map((c) => (c.kind === targetType ? patch(c) : c)));
      }
    } catch { /* ignore */ }
  };

  const handleCreateRehearsal = async (e) => {
    e.preventDefault();
    if (!user) return navigate('/login?next=/church');
    if (submittingRehearsal) return;
    setSubmittingRehearsal(true);
    const chosenSet = userSetlists.find((s) => Number(s.id) === Number(rehSetlistId));
    try {
      const res = await fetch('/church_api.php?action=create_rehearsal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          church_id: feedScope,
          title: rehTitle,
          rehearsal_date: rehDate,
          rehearsal_time: rehTime,
          location: rehLocation,
          repeat_weekly: rehRepeat,
          setlist_id: rehSetlistId,
          setlist_title: chosenSet?.name || chosenSet?.title || '',
          notes: rehNotes,
        }),
      });
      const data = await res.json();
      if (data?.ok) {
        triggerHaptic('Success');
        setShowRehearsalModal(false);
        setRehTitle('');
        setRehLocation('');
        setRehNotes('');
        loadSchedule();
        showToast(language === 'ru' ? 'Репетиция добавлена' : language === 'en' ? 'Rehearsal added' : 'Փորձը ավելացվեց');
      } else {
        showToast(data?.error || ui.error);
      }
    } catch {
      showToast(ui.error);
    }
    setSubmittingRehearsal(false);
  };

  const handleDeleteRehearsal = async (id) => {
    if (!window.confirm(ui.deleteConfirm)) return;
    triggerHaptic('Medium');
    try {
      const res = await fetch('/church_api.php?action=delete_rehearsal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id }),
      });
      const data = await res.json();
      if (data?.ok) {
        setCalendarItems((prev) => prev.filter((item) => !(item.kind === 'rehearsal' && Number(item.id) === Number(id))));
        setRehearsals((prev) => prev.filter((r) => Number(r.id) !== Number(id)));
      }
    } catch {
      showToast(ui.error);
    }
  };

  const handleJoinChurch = async (churchId, inviteCode = '') => {
    if (!user) return navigate('/login?next=/church');
    triggerHaptic('Medium');
    try {
      const res = await fetch('/church_api.php?action=join_church', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ church_id: churchId, invite_code: inviteCode }),
      });
      const data = await res.json();
      if (data?.ok) {
        triggerHaptic('Success');
        showToast(
          data.status === 'approved'
            ? (language === 'ru' ? 'Вы вступили' : language === 'en' ? 'Joined!' : 'Միացաք համայնքին')
            : (language === 'ru' ? 'Заявка отправлена' : language === 'en' ? 'Request sent' : 'Հայտը ուղարկվեց'),
        );
        setInviteCodeInput('');
        await Promise.all([loadChurches(debouncedChurchQuery), loadMyChurch()]);
      } else {
        showToast(data?.error || ui.error);
      }
    } catch {
      showToast(ui.error);
    }
  };

  const handleCreateChurch = async (e) => {
    e.preventDefault();
    if (!user) return navigate('/login?next=/church');
    if (submittingChurch) return;
    setSubmittingChurch(true);
    try {
      const res = await fetch('/church_api.php?action=create_church', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          name: newChurchName,
          city: newChurchCity,
          service_time: newChurchService,
          description: newChurchDesc,
          church_type: newChurchType,
          is_open: newChurchOpen,
        }),
      });
      const data = await res.json();
      if (data?.ok) {
        triggerHaptic('Success');
        const createdName = newChurchName;
        setShowCreateChurch(false);
        setNewChurchName('');
        setNewChurchCity('');
        setNewChurchService('');
        setNewChurchDesc('');
        await Promise.all([loadMyChurch(), loadChurches(debouncedChurchQuery)]);
        setFeedScope(data.church_id);
        setSelectedChurchId(data.church_id);
        setQrInviteTarget({ name: createdName, invite_code: data.invite_code });
        showToast(`${ui.createChurch} • ${data.invite_code}`);
      } else {
        showToast(data?.error || ui.error);
      }
    } catch {
      showToast(ui.error);
    }
    setSubmittingChurch(false);
  };

  const handleManageMember = async (targetUserId, decision, val = 'member') => {
    if (!primaryChurch) return;
    if (decision === 'reject') {
      const confirmMsg = language === 'ru'
        ? 'Удалить этого участника из общины?'
        : language === 'en'
        ? 'Remove this member from the church?'
        : 'Հեռացնե՞լ այս անդամին համայնքից։';
      if (!window.confirm(confirmMsg)) return;
    }
    triggerHaptic('Light');
    try {
      const payload =
        decision === 'ministry'
          ? { church_id: primaryChurch.id, target_user_id: targetUserId, decision, ministry: val }
          : { church_id: primaryChurch.id, target_user_id: targetUserId, decision, role: val };
      const res = await fetch('/church_api.php?action=manage_member', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data?.ok) {
        loadMyChurch(primaryChurch.id);
        showToast(language === 'ru' ? 'Обновлено' : language === 'en' ? 'Updated' : 'Թարմացվեց');
      } else {
        showToast(data?.error || ui.error);
      }
    } catch {
      showToast(ui.error);
    }
  };

  const openEditChurchModal = () => {
    if (!primaryChurch) return;
    setEditChurchName(primaryChurch.name || '');
    setEditChurchCity(primaryChurch.city || '');
    setEditChurchService(primaryChurch.service_time || '');
    setEditChurchDesc(primaryChurch.description || '');
    setEditChurchOpen(Boolean(Number(primaryChurch.is_open ?? 1)));
    setShowEditChurch(true);
  };

  const handleUpdateChurch = async (e) => {
    e.preventDefault();
    if (!primaryChurch || savingChurchEdit) return;
    setSavingChurchEdit(true);
    try {
      const res = await fetch('/church_api.php?action=update_church', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          church_id: primaryChurch.id,
          name: editChurchName,
          city: editChurchCity,
          service_time: editChurchService,
          description: editChurchDesc,
          is_open: editChurchOpen,
        }),
      });
      const data = await res.json();
      if (data?.ok) {
        triggerHaptic('Success');
        setShowEditChurch(false);
        await Promise.all([loadMyChurch(primaryChurch.id), loadChurches(debouncedChurchQuery)]);
        showToast(language === 'ru' ? 'Сохранено' : language === 'en' ? 'Saved' : 'Պահպանվեց');
      } else {
        showToast(data?.error || ui.error);
      }
    } catch {
      showToast(ui.error);
    }
    setSavingChurchEdit(false);
  };

  const handleLeaveChurch = async () => {
    if (!primaryChurch) return;
    const msg = language === 'ru'
      ? `Выйти из «${primaryChurch.name}»?`
      : language === 'en'
      ? `Leave "${primaryChurch.name}"?`
      : `Դուրս գա՞լ «${primaryChurch.name}» համայնքից։`;
    if (!window.confirm(msg)) return;
    triggerHaptic('Medium');
    try {
      const res = await fetch('/church_api.php?action=leave_church', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ church_id: primaryChurch.id }),
      });
      const data = await res.json();
      if (data?.ok) {
        setSelectedChurchId(0);
        if (feedScope === Number(primaryChurch.id)) setFeedScope(0);
        await Promise.all([loadMyChurch(0), loadChurches(debouncedChurchQuery)]);
        showToast(language === 'ru' ? 'Вы вышли из общины' : language === 'en' ? 'Left church' : 'Դուրս եկաք համայնքից');
      }
    } catch {
      showToast(ui.error);
    }
  };

  return (
    <div className="ch2-page animate-fade-in">
      {/* Compact Native Header with Glisse Liquid Glass icon buttons */}
      <header className="ch2-header">
        <GlisseButton
          variant="glass"
          size="lg"
          className="ch2-glisse-icon-btn"
          data-native-route-back="true"
          onClick={() => {
            triggerHaptic('Light');
            navigate(-1);
          }}
          aria-label="Back"
          icon={
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          }
        />

        <div className="ch2-header-center">
          <h1>{ui.title}</h1>
          {approvedChurches.length > 0 && activeTab !== 'church' && (
            <select
              className="ch2-scope-select"
              value={feedScope}
              onChange={(e) => {
                triggerHaptic('Selection');
                setFeedScope(Number(e.target.value));
              }}
              aria-label="Community scope"
            >
              <option value={0}>{ui.global}</option>
              {approvedChurches.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <GlisseButton
          variant="filled"
          size="lg"
          className="ch2-glisse-icon-btn is-primary"
          onClick={() => {
            triggerHaptic('Light');
            if (!user) return navigate('/login?next=/church');
            if (activeTab === 'schedule') setShowRehearsalModal(true);
            else if (activeTab === 'church') setShowCreateChurch(true);
            else setShowComposer(true);
          }}
          aria-label={ui.newPost}
          icon={
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          }
        />
      </header>

      {/* Glisse Liquid Glass 3-Tab Segmented Control */}
      <SegmentedControl
        size="lg"
        className="ch2-glisse-tabs"
        aria-label="Church sections"
        items={[
          { value: 'feed', label: ui.tabs.feed },
          { value: 'schedule', label: ui.tabs.schedule },
          {
            value: 'church',
            label: (
              <span className="ch2-tab-label-wrap">
                <span>{ui.tabs.church}</span>
                {isLeader && pendingMembers.length > 0 && (
                  <span className="ch2-badge">{pendingMembers.length}</span>
                )}
              </span>
            ),
          },
        ]}
        value={activeTab}
        onValueChange={(val) => {
          if (val) {
            triggerHaptic('Selection');
            setActiveTab(val);
          }
        }}
      />

      {toast && <div className="ch2-toast">{toast}</div>}

      {joinParam && inviteCodeInput && (
        <div className="ch2-banner">
          <span>{ui.joinCodePlaceholder}: <strong>{inviteCodeInput}</strong></span>
          <button type="button" className="ch2-btn-primary is-sm" onClick={() => handleJoinChurch(0, inviteCodeInput)}>
            {ui.join}
          </button>
        </div>
      )}

      {!user && (
        <div className="ch2-banner">
          <span>{ui.loginText}</span>
          <Link to="/login?next=/church" className="ch2-btn-primary is-sm">
            {ui.login}
          </Link>
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════
          TAB 1: FEED (Posts, Prayers, Announcements, Events)
         ════════════════════════════════════════════════════════════════ */}
      {activeTab === 'feed' && (
        <section className="ch2-section">
          {/* Quick compose trigger bar */}
          <button
            type="button"
            className="ch2-compose-trigger"
            onClick={() => {
              triggerHaptic('Light');
              if (!user) return navigate('/login?next=/church');
              setShowComposer(true);
            }}
          >
            <span className="ch2-avatar-sm">{user ? getInitials(user.name || user.username) : '+'}</span>
            <span className="ch2-compose-placeholder">{ui.composeHint}</span>
          </button>

          {/* Compact Type Filter Strip */}
          <div className="ch2-chip-row" data-no-swipe="true">
            {['all', 'prayer', 'announcement', 'event'].map((key) => (
              <button
                key={key}
                type="button"
                className={`ch2-chip ${typeFilter === key ? 'is-active' : ''}`}
                onClick={() => {
                  triggerHaptic('Selection');
                  setTypeFilter(key);
                }}
              >
                {ui.types[key]}
              </button>
            ))}
          </div>

          {/* Posts List */}
          <div className="ch2-list">
            {loadingFeed ? (
              <ChurchFeedSkeleton />
            ) : posts.length === 0 ? (
              <div className="ch2-empty">
                <p>{ui.emptyFeed}</p>
              </div>
            ) : (
              posts.map((post) => (
                <article key={post.id} className={`ch2-card ch2-post type-${post.type}`}>
                  <div className="ch2-post-head">
                    <div className="ch2-author">
                      <span className="ch2-avatar-sm">{getInitials(post.author_name)}</span>
                      <div className="ch2-author-meta">
                        <strong>{post.author_name}</strong>
                        <small>{String(post.created_at || '').slice(0, 16)}</small>
                      </div>
                    </div>
                    <span className={`ch2-tag type-${post.type}`}>
                      {ui.types[post.type] || ui.types.announcement}
                    </span>
                  </div>

                  {post.title && <h3 className="ch2-post-title">{post.title}</h3>}
                  <p className="ch2-post-body">{post.body}</p>

                  {(post.event_date || post.location) && (
                    <div className="ch2-meta-chips">
                      {post.event_date && <span>{post.event_date}</span>}
                      {post.location && <span>{post.location}</span>}
                    </div>
                  )}

                  <div className="ch2-post-foot">
                    <button
                      type="button"
                      className={`ch2-action-pill ${post.has_prayed ? 'is-prayed' : ''}`}
                      onClick={() => handleTogglePray(post.id)}
                    >
                      <span>{ui.pray}</span>
                      <strong>{post.pray_count || 0}</strong>
                    </button>

                    {post.type === 'event' && (
                      <>
                        <button
                          type="button"
                          className={`ch2-action-pill ${post.my_rsvp === 'going' ? 'is-going' : ''}`}
                          onClick={() => handleRsvp('event', post.id, 'going')}
                        >
                          {ui.going} ({post.rsvp_going_count || 0})
                        </button>
                        <button
                          type="button"
                          className={`ch2-action-pill ${post.my_rsvp === 'cant' ? 'is-cant' : ''}`}
                          onClick={() => handleRsvp('event', post.id, 'cant')}
                        >
                          {ui.cant}
                        </button>
                      </>
                    )}

                    {user && Number(user.id) === Number(post.user_id) && (
                      <button
                        type="button"
                        className="ch2-del-link"
                        onClick={() => handleDeletePost(post.id)}
                      >
                        {ui.delete}
                      </button>
                    )}
                  </div>
                </article>
              ))
            )}
          </div>
        </section>
      )}

      {/* ════════════════════════════════════════════════════════════════
          TAB 2: SCHEDULE (Unified Rehearsals + Events + Optional Calendar)
         ════════════════════════════════════════════════════════════════ */}
      {activeTab === 'schedule' && (
        <section className="ch2-section">
          {/* Quick Actions Row */}
          <div className="ch2-quick-actions">
            <button
              type="button"
              className="ch2-btn-primary"
              onClick={() => {
                triggerHaptic('Light');
                if (!user) return navigate('/login?next=/church?tab=schedule');
                setShowRehearsalModal(true);
              }}
            >
              + {ui.scheduleReh}
            </button>
            <Link to="/service-planner" className="ch2-btn-ghost">
              {ui.servicePlan}
            </Link>
          </div>

          {/* Filter & Calendar Toggle Row */}
          <div className="ch2-schedule-bar">
            <div className="ch2-chip-row" data-no-swipe="true">
              {[
                { id: 'all', label: ui.types.all },
                { id: 'rehearsal', label: language === 'ru' ? 'Репетиции' : language === 'en' ? 'Rehearsals' : 'Փորձեր' },
                { id: 'event', label: ui.types.event },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`ch2-chip ${calFilter === opt.id ? 'is-active' : ''}`}
                  onClick={() => {
                    triggerHaptic('Selection');
                    setCalFilter(opt.id);
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`ch2-chip ${showCalendarGrid ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('Light');
                setShowCalendarGrid((v) => !v);
              }}
            >
              {ui.calendarBtn}
            </button>
          </div>

          {/* Collapsible Compact Calendar */}
          {showCalendarGrid && (
            <div className="ch2-card ch2-cal-card">
              <div className="ch2-cal-nav">
                <button
                  type="button"
                  className="ch2-cal-arrow"
                  onClick={() => {
                    const d = new Date(calCursor);
                    d.setMonth(d.getMonth() - 1);
                    setCalCursor(d);
                  }}
                >
                  ‹
                </button>
                <strong>
                  {calCursor.toLocaleDateString(language === 'ru' ? 'ru-RU' : language === 'en' ? 'en-US' : 'hy-AM', {
                    month: 'long',
                    year: 'numeric',
                  })}
                </strong>
                <button
                  type="button"
                  className="ch2-cal-arrow"
                  onClick={() => {
                    const d = new Date(calCursor);
                    d.setMonth(d.getMonth() + 1);
                    setCalCursor(d);
                  }}
                >
                  ›
                </button>
                {selectedCalDate && (
                  <button
                    type="button"
                    className="ch2-chip is-active"
                    onClick={() => setSelectedCalDate('')}
                  >
                    {ui.allUpcoming}
                  </button>
                )}
              </div>

              <div className="ch2-cal-grid">
                {(language === 'ru'
                  ? ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
                  : language === 'en'
                  ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
                  : ['Երկ', 'Երք', 'Չոր', 'Հնգ', 'Ուր', 'Շբթ', 'Կիր']
                ).map((dow) => (
                  <div key={dow} className="ch2-cal-dow">{dow}</div>
                ))}
                {calendarCells.map((cell) => {
                  const hasDot = calendarItems.some(
                    (it) => it.date === cell.iso && (calFilter === 'all' || it.kind === calFilter),
                  );
                  const isToday = cell.iso === toIsoDate(new Date());
                  const isSelected = selectedCalDate === cell.iso;
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      className={`ch2-cal-cell ${cell.outside ? 'is-outside' : ''} ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}`}
                      onClick={() => {
                        triggerHaptic('Selection');
                        setSelectedCalDate((prev) => (prev === cell.iso ? '' : cell.iso));
                      }}
                    >
                      <span>{cell.date.getDate()}</span>
                      {hasDot && <span className="ch2-cal-dot" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Unified Upcoming List */}
          <div className="ch2-list">
            {loadingSchedule ? (
              <ChurchFeedSkeleton />
            ) : filteredScheduleItems.length === 0 ? (
              <div className="ch2-empty">
                <p>{ui.emptySchedule}</p>
              </div>
            ) : (
              filteredScheduleItems.map((item) => {
                const canDeleteReh =
                  item.kind === 'rehearsal' &&
                  user &&
                  rehearsalOwnerMap.get(Number(item.id)) === Number(user.id);
                return (
                  <article key={`${item.kind}_${item.id}`} className="ch2-card ch2-event-card">
                    <div className="ch2-post-head">
                      <span className={`ch2-tag type-${item.kind === 'rehearsal' ? 'announcement' : 'event'}`}>
                        {item.kind === 'rehearsal'
                          ? (language === 'ru' ? 'Репетиция' : language === 'en' ? 'Rehearsal' : 'Փորձ')
                          : ui.types.event}
                      </span>
                      <small className="ch2-date-label">{item.date_label || item.date}</small>
                    </div>
                    <h3 className="ch2-post-title">{item.title}</h3>
                    {item.subtitle && <p className="ch2-post-body">{item.subtitle}</p>}
                    {(item.location || item.setlist_title) && (
                      <div className="ch2-meta-chips">
                        {item.location && <span>{item.location}</span>}
                        {item.setlist_title && (
                          <button
                            type="button"
                            className="ch2-setlist-link"
                            onClick={() => item.setlist_id && navigate(`/setlists/${item.setlist_id}`)}
                          >
                            {item.setlist_title} →
                          </button>
                        )}
                      </div>
                    )}
                    <div className="ch2-post-foot">
                      <button
                        type="button"
                        className={`ch2-action-pill ${item.my_rsvp === 'going' ? 'is-going' : ''}`}
                        onClick={() => handleRsvp(item.kind, item.id, 'going')}
                      >
                        {ui.going} ({item.rsvp_going_count || 0})
                      </button>
                      <button
                        type="button"
                        className={`ch2-action-pill ${item.my_rsvp === 'cant' ? 'is-cant' : ''}`}
                        onClick={() => handleRsvp(item.kind, item.id, 'cant')}
                      >
                        {ui.cant} ({item.rsvp_cant_count || 0})
                      </button>
                      {canDeleteReh && (
                        <button
                          type="button"
                          className="ch2-del-link"
                          onClick={() => handleDeleteRehearsal(item.id)}
                        >
                          {ui.delete}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* ════════════════════════════════════════════════════════════════
          TAB 3: CHURCH (My Church Card + Discover / Join / Create)
         ════════════════════════════════════════════════════════════════ */}
      {activeTab === 'church' && (
        <section className="ch2-section">
          {/* My Church Hero Card */}
          {primaryChurch ? (
            <div className="ch2-card ch2-my-church">
              {memberships.length > 1 && (
                <div className="ch2-chip-row" data-no-swipe="true">
                  {memberships.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`ch2-chip ${Number(primaryChurch.id) === Number(m.id) ? 'is-active' : ''}`}
                      onClick={() => {
                        triggerHaptic('Selection');
                        setSelectedChurchId(Number(m.id));
                      }}
                    >
                      {m.name}
                    </button>
                  ))}
                </div>
              )}

              <div className="ch2-mc-top">
                <div>
                  <span className="ch2-tag type-announcement">{roleLabel(primaryChurch.my_role)}</span>
                  <h2 className="ch2-mc-name">{primaryChurch.name}</h2>
                  <p className="ch2-mc-sub">
                    {[primaryChurch.city, primaryChurch.service_time].filter(Boolean).join(' • ') || ui.myChurch}
                  </p>
                </div>
              </div>

              <div className="ch2-mc-actions">
                {primaryChurch.invite_code && (
                  <>
                    <button
                      type="button"
                      className="ch2-btn-ghost is-sm"
                      onClick={() => handleCopyCode(primaryChurch.invite_code)}
                    >
                      {primaryChurch.invite_code} · {ui.copyCode}
                    </button>
                    <button
                      type="button"
                      className="ch2-btn-ghost is-sm"
                      onClick={() => setQrInviteTarget(primaryChurch)}
                    >
                      {ui.qrInvite}
                    </button>
                  </>
                )}
                {isLeader && (
                  <button
                    type="button"
                    className="ch2-btn-ghost is-sm"
                    onClick={openEditChurchModal}
                  >
                    {language === 'ru' ? 'Настройки' : language === 'en' ? 'Edit' : 'Խմբագրել'}
                  </button>
                )}
                <button
                  type="button"
                  className="ch2-del-link"
                  onClick={handleLeaveChurch}
                >
                  {language === 'ru' ? 'Выйти' : language === 'en' ? 'Leave' : 'Դուրս գալ'}
                </button>
              </div>

              {/* Pending Requests (for leaders) */}
              {isLeader && pendingMembers.length > 0 && (
                <div className="ch2-subblock">
                  <div className="ch2-subblock-title">
                    {ui.pendingReq} ({pendingMembers.length})
                  </div>
                  {pendingMembers.map((m) => (
                    <div key={m.user_id} className="ch2-member-row">
                      <button
                        type="button"
                        className="ch2-member-btn"
                        onClick={() => navigate(`/profile/${m.user_id}`)}
                      >
                        <span className="ch2-avatar-sm">{getInitials(m.user_name)}</span>
                        <span>{m.user_name}</span>
                      </button>
                      <div className="ch2-row-actions">
                        <button
                          type="button"
                          className="ch2-btn-primary is-xs"
                          onClick={() => handleManageMember(m.user_id, 'approve')}
                        >
                          ✓
                        </button>
                        <button
                          type="button"
                          className="ch2-del-link"
                          onClick={() => handleManageMember(m.user_id, 'reject')}
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Always-Visible Members Directory (tap any member -> profile) */}
              <div className="ch2-subblock">
                <div className="ch2-subblock-title">
                  {ui.members} ({members.length})
                </div>
                {members.map((m) => (
                  <div key={m.user_id} className="ch2-member-row is-stacked-controls">
                    <button
                      type="button"
                      className="ch2-member-btn"
                      onClick={() => navigate(`/profile/${m.user_id}`)}
                    >
                      <span className="ch2-avatar-sm">{getInitials(m.user_name)}</span>
                      <div className="ch2-member-info">
                        <strong>{m.user_name}</strong>
                        <small>
                          {roleLabel(m.role)}
                          {m.ministry ? ` · ${ministryLabel(m.ministry)}` : ''}
                        </small>
                      </div>
                    </button>
                    {isLeader && (
                      <div className="ch2-member-controls">
                        <select
                          className="ch2-mini-select"
                          value={m.ministry || ''}
                          onChange={(e) => handleManageMember(m.user_id, 'ministry', e.target.value)}
                          aria-label="Ministry"
                        >
                          <option value="">{language === 'ru' ? 'Служение' : language === 'en' ? 'Ministry' : 'Ծառայություն'}</option>
                          <option value="worship">{ministryLabel('worship')}</option>
                          <option value="kids">{ministryLabel('kids')}</option>
                          <option value="prayer">{ministryLabel('prayer')}</option>
                          <option value="media">{ministryLabel('media')}</option>
                          <option value="hospitality">{ministryLabel('hospitality')}</option>
                        </select>
                        {Number(m.user_id) !== Number(user?.id) && (
                          <>
                            <select
                              className="ch2-mini-select"
                              value={m.role}
                              onChange={(e) => handleManageMember(m.user_id, 'role', e.target.value)}
                              aria-label="Role"
                            >
                              <option value="member">{roleLabel('member')}</option>
                              <option value="worship_leader">{roleLabel('worship_leader')}</option>
                              <option value="leader">{roleLabel('leader')}</option>
                              <option value="pastor">{roleLabel('pastor')}</option>
                            </select>
                            <button
                              type="button"
                              className="ch2-del-link is-compact"
                              onClick={() => handleManageMember(m.user_id, 'reject')}
                              aria-label="Remove member"
                            >
                              ✕
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            /* Clean Join-by-Code + Create Card when not in a church yet */
            <div className="ch2-card ch2-onboard-card">
              <div className="ch2-code-row">
                <input
                  type="text"
                  className="ch2-input"
                  placeholder={ui.joinCodePlaceholder}
                  value={inviteCodeInput}
                  onChange={(e) => setInviteCodeInput(e.target.value.toUpperCase())}
                />
                <button
                  type="button"
                  className="ch2-btn-primary is-sm"
                  disabled={!inviteCodeInput.trim()}
                  onClick={() => handleJoinChurch(0, inviteCodeInput.trim())}
                >
                  {ui.join}
                </button>
              </div>
              <button
                type="button"
                className="ch2-btn-ghost"
                onClick={() => (user ? setShowCreateChurch(true) : navigate('/login?next=/church'))}
              >
                + {ui.createChurch}
              </button>
            </div>
          )}

          {/* Discover Churches Section */}
          <div className="ch2-dir-head">
            <h2>{ui.findChurches}</h2>
            {primaryChurch && (
              <button
                type="button"
                className="ch2-btn-ghost is-sm"
                onClick={() => (user ? setShowCreateChurch(true) : navigate('/login?next=/church'))}
              >
                + {ui.createChurch}
              </button>
            )}
          </div>

          <input
            type="search"
            className="ch2-input ch2-search"
            placeholder={ui.searchPlaceholder}
            value={churchQuery}
            onChange={(e) => setChurchQuery(e.target.value)}
          />

          <div className="ch2-list">
            {loadingChurches ? (
              <ChurchFeedSkeleton />
            ) : churches.length === 0 ? (
              <div className="ch2-empty">
                <p>{ui.emptyChurches}</p>
              </div>
            ) : (
              churches.map((c) => (
                <div key={c.id} className="ch2-card ch2-dir-item">
                  <div className="ch2-dir-info">
                    <div className="ch2-dir-title-row">
                      <h3>{c.name}</h3>
                      <span className="ch2-count-pill">{c.member_count || 0}</span>
                    </div>
                    {(c.city || c.service_time) && (
                      <p className="ch2-dir-sub">
                        {[c.city, c.service_time].filter(Boolean).join(' • ')}
                      </p>
                    )}
                    {c.description && <p className="ch2-dir-desc">{c.description}</p>}
                  </div>
                  <div className="ch2-dir-action">
                    {c.my_status === 'approved' ? (
                      <button
                        type="button"
                        className="ch2-btn-ghost is-sm"
                        onClick={() => {
                          triggerHaptic('Selection');
                          setFeedScope(Number(c.id));
                          setActiveTab('feed');
                        }}
                      >
                        {ui.openFeed} →
                      </button>
                    ) : c.my_status === 'pending' ? (
                      <span className="ch2-tag">{ui.pending}</span>
                    ) : (
                      <button
                        type="button"
                        className="ch2-btn-primary is-sm"
                        onClick={() => handleJoinChurch(c.id)}
                      >
                        {ui.join}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* ════════════════════════════════════════════════════════════════
          MODALS (Bottom-Sheet Style, Keyboard-Safe)
         ════════════════════════════════════════════════════════════════ */}
      {showComposer && createPortal(
        <div className="ch2-modal-backdrop" onClick={() => setShowComposer(false)}>
          <form className="ch2-sheet" onClick={(e) => e.stopPropagation()} onSubmit={handleCreatePost}>
            <div className="ch2-sheet-handle" />
            <h3>{ui.newPost}</h3>
            <div className="ch2-chip-row">
              {['prayer', 'announcement', 'event'].map((tKey) => (
                <button
                  key={tKey}
                  type="button"
                  className={`ch2-chip ${postType === tKey ? 'is-active' : ''}`}
                  onClick={() => setPostType(tKey)}
                >
                  {ui.types[tKey]}
                </button>
              ))}
            </div>
            <input
              type="text"
              className="ch2-input"
              placeholder={language === 'ru' ? 'Заголовок (необязательно)' : language === 'en' ? 'Title (optional)' : 'Վերնագիր (ըստ ցանկության)'}
              value={postTitle}
              onChange={(e) => setPostTitle(e.target.value)}
            />
            <textarea
              className="ch2-input"
              rows={3}
              required
              placeholder={ui.composeHint}
              value={postBody}
              onChange={(e) => setPostBody(e.target.value)}
            />
            {postType === 'event' && (
              <>
                <div className="ch2-two-col">
                  <input type="date" className="ch2-input" value={postEventDate} onChange={(e) => setPostEventDate(e.target.value)} />
                  <input type="time" className="ch2-input" value={postEventTime} onChange={(e) => setPostEventTime(e.target.value)} />
                </div>
                <input
                  type="text"
                  className="ch2-input"
                  placeholder={language === 'ru' ? 'Место' : language === 'en' ? 'Location' : 'Վայր'}
                  value={postLocation}
                  onChange={(e) => setPostLocation(e.target.value)}
                />
              </>
            )}
            {postType === 'prayer' && (
              <label className="ch2-check">
                <input type="checkbox" checked={postAnon} onChange={(e) => setPostAnon(e.target.checked)} />
                <span>{language === 'ru' ? 'Анонимно' : language === 'en' ? 'Anonymous' : 'Անանուն'}</span>
              </label>
            )}
            <div className="ch2-sheet-foot">
              <button type="button" className="ch2-btn-ghost" onClick={() => setShowComposer(false)}>
                {ui.close}
              </button>
              <button type="submit" className="ch2-btn-primary" disabled={submittingPost}>
                {submittingPost ? '...' : ui.publish}
              </button>
            </div>
          </form>
        </div>,
        document.body,
      )}

      {showRehearsalModal && createPortal(
        <div className="ch2-modal-backdrop" onClick={() => setShowRehearsalModal(false)}>
          <form className="ch2-sheet" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateRehearsal}>
            <div className="ch2-sheet-handle" />
            <h3>{ui.scheduleReh}</h3>
            <input
              type="text"
              className="ch2-input"
              required
              placeholder={language === 'ru' ? 'Название репетиции' : language === 'en' ? 'Rehearsal title' : 'Փորձի վերնագիրը'}
              value={rehTitle}
              onChange={(e) => setRehTitle(e.target.value)}
            />
            <div className="ch2-two-col">
              <input type="date" className="ch2-input" required value={rehDate} onChange={(e) => setRehDate(e.target.value)} />
              <input type="time" className="ch2-input" value={rehTime} onChange={(e) => setRehTime(e.target.value)} />
            </div>
            <input
              type="text"
              className="ch2-input"
              placeholder={language === 'ru' ? 'Место' : language === 'en' ? 'Location' : 'Վայր'}
              value={rehLocation}
              onChange={(e) => setRehLocation(e.target.value)}
            />
            {userSetlists.length > 0 && (
              <select className="ch2-input" value={rehSetlistId} onChange={(e) => setRehSetlistId(Number(e.target.value))}>
                <option value={0}>{language === 'ru' ? 'Прикрепить список песен' : language === 'en' ? 'Attach setlist (optional)' : 'Կցել երգացանկ (ըստ ցանկության)'}</option>
                {userSetlists.map((s) => (
                  <option key={s.id} value={s.id}>{s.name || s.title}</option>
                ))}
              </select>
            )}
            <textarea
              className="ch2-input"
              rows={2}
              placeholder={language === 'ru' ? 'Заметки...' : language === 'en' ? 'Notes...' : 'Նշումներ...'}
              value={rehNotes}
              onChange={(e) => setRehNotes(e.target.value)}
            />
            <label className="ch2-check">
              <input type="checkbox" checked={rehRepeat} onChange={(e) => setRehRepeat(e.target.checked)} />
              <span>{language === 'ru' ? 'Повторять еженедельно' : language === 'en' ? 'Repeat weekly' : 'Կրկնել ամեն շաբաթ'}</span>
            </label>
            <div className="ch2-sheet-foot">
              <button type="button" className="ch2-btn-ghost" onClick={() => setShowRehearsalModal(false)}>
                {ui.close}
              </button>
              <button type="submit" className="ch2-btn-primary" disabled={submittingRehearsal}>
                {submittingRehearsal ? '...' : ui.save}
              </button>
            </div>
          </form>
        </div>,
        document.body,
      )}

      {showCreateChurch && createPortal(
        <div className="ch2-modal-backdrop" onClick={() => setShowCreateChurch(false)}>
          <form className="ch2-sheet" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateChurch}>
            <div className="ch2-sheet-handle" />
            <h3>{ui.createChurch}</h3>
            <div className="ch2-chip-row">
              <button
                type="button"
                className={`ch2-chip ${newChurchType === 'church' ? 'is-active' : ''}`}
                onClick={() => setNewChurchType('church')}
              >
                {language === 'ru' ? 'Церковь' : language === 'en' ? 'Church' : 'Եկեղեցի'}
              </button>
              <button
                type="button"
                className={`ch2-chip ${newChurchType === 'worship_group' ? 'is-active' : ''}`}
                onClick={() => setNewChurchType('worship_group')}
              >
                {language === 'ru' ? 'Группа прославления' : language === 'en' ? 'Worship Group' : 'Փառաբանության խումբ'}
              </button>
            </div>
            <input
              type="text"
              className="ch2-input"
              required
              placeholder={language === 'ru' ? 'Название' : language === 'en' ? 'Name' : 'Անվանումը'}
              value={newChurchName}
              onChange={(e) => setNewChurchName(e.target.value)}
            />
            <input
              type="text"
              className="ch2-input"
              placeholder={language === 'ru' ? 'Город' : language === 'en' ? 'City' : 'Քաղաք'}
              value={newChurchCity}
              onChange={(e) => setNewChurchCity(e.target.value)}
            />
            <input
              type="text"
              className="ch2-input"
              placeholder={language === 'ru' ? 'Время собраний' : language === 'en' ? 'Service time' : 'Հավաքների ժամ (օր. Կիրակի 11:00)'}
              value={newChurchService}
              onChange={(e) => setNewChurchService(e.target.value)}
            />
            <textarea
              className="ch2-input"
              rows={2}
              placeholder={language === 'ru' ? 'Описание' : language === 'en' ? 'Description' : 'Նկարագրություն'}
              value={newChurchDesc}
              onChange={(e) => setNewChurchDesc(e.target.value)}
            />
            <label className="ch2-check">
              <input type="checkbox" checked={newChurchOpen} onChange={(e) => setNewChurchOpen(e.target.checked)} />
              <span>{language === 'ru' ? 'Открытое вступление' : language === 'en' ? 'Open join (no approval needed)' : 'Բաց միացում (առանց հաստատման)'}</span>
            </label>
            <div className="ch2-sheet-foot">
              <button type="button" className="ch2-btn-ghost" onClick={() => setShowCreateChurch(false)}>
                {ui.close}
              </button>
              <button type="submit" className="ch2-btn-primary" disabled={submittingChurch}>
                {submittingChurch ? '...' : ui.createChurch}
              </button>
            </div>
          </form>
        </div>,
        document.body,
      )}

      {showEditChurch && createPortal(
        <div className="ch2-modal-backdrop" onClick={() => setShowEditChurch(false)}>
          <form className="ch2-sheet" onClick={(e) => e.stopPropagation()} onSubmit={handleUpdateChurch}>
            <div className="ch2-sheet-handle" />
            <h3>{language === 'ru' ? 'Настройки общины' : language === 'en' ? 'Edit Church' : 'Խմբագրել համայնքը'}</h3>
            <input
              type="text"
              className="ch2-input"
              required
              placeholder={language === 'ru' ? 'Название' : language === 'en' ? 'Name' : 'Անվանումը'}
              value={editChurchName}
              onChange={(e) => setEditChurchName(e.target.value)}
            />
            <input
              type="text"
              className="ch2-input"
              placeholder={language === 'ru' ? 'Город' : language === 'en' ? 'City' : 'Քաղաք'}
              value={editChurchCity}
              onChange={(e) => setEditChurchCity(e.target.value)}
            />
            <input
              type="text"
              className="ch2-input"
              placeholder={language === 'ru' ? 'Время собраний' : language === 'en' ? 'Service time' : 'Հավաքների ժամ'}
              value={editChurchService}
              onChange={(e) => setEditChurchService(e.target.value)}
            />
            <textarea
              className="ch2-input"
              rows={2}
              placeholder={language === 'ru' ? 'Описание' : language === 'en' ? 'Description' : 'Նկարագրություն'}
              value={editChurchDesc}
              onChange={(e) => setEditChurchDesc(e.target.value)}
            />
            <label className="ch2-check">
              <input type="checkbox" checked={editChurchOpen} onChange={(e) => setEditChurchOpen(e.target.checked)} />
              <span>{language === 'ru' ? 'Открытое вступление' : language === 'en' ? 'Open join (no approval needed)' : 'Բաց միացում (առանց հաստատման)'}</span>
            </label>
            <div className="ch2-sheet-foot">
              <button type="button" className="ch2-btn-ghost" onClick={() => setShowEditChurch(false)}>
                {ui.close}
              </button>
              <button type="submit" className="ch2-btn-primary" disabled={savingChurchEdit}>
                {savingChurchEdit ? '...' : ui.save}
              </button>
            </div>
          </form>
        </div>,
        document.body,
      )}

      {qrInviteTarget && qrMatrix && createPortal(
        <div className="ch2-modal-backdrop" onClick={() => setQrInviteTarget(null)}>
          <div className="ch2-sheet ch2-qr-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="ch2-sheet-handle" />
            <h3>{qrInviteTarget.name}</h3>
            <div className="ch2-qr-box">
              <svg width="176" height="176" viewBox={`0 0 ${qrMatrix.matrix.length} ${qrMatrix.matrix.length}`} shapeRendering="crispEdges">
                <rect width={qrMatrix.matrix.length} height={qrMatrix.matrix.length} fill="#ffffff" />
                {qrMatrix.matrix.map((row, r) =>
                  row.map((cell, c) =>
                    cell === 1 ? <rect key={`${r}_${c}`} x={c} y={r} width={1} height={1} fill="#111827" /> : null,
                  ),
                )}
              </svg>
            </div>
            <strong className="ch2-qr-code">{qrInviteTarget.invite_code}</strong>
            <div className="ch2-sheet-foot">
              <button type="button" className="ch2-btn-ghost" onClick={() => setQrInviteTarget(null)}>
                {ui.close}
              </button>
              <button
                type="button"
                className="ch2-btn-primary"
                onClick={() => nativeShare({ title: qrInviteTarget.name, text: `${qrInviteTarget.name} — ${qrInviteTarget.invite_code}`, url: qrMatrix.url })}
              >
                {language === 'ru' ? 'Поделиться' : language === 'en' ? 'Share' : 'Կիսվել'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
