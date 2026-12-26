import { errorText } from './utils/errorText';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, lazy, Suspense } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ViewType,
  SettingsTab,
  Member,
  ChurchBranch,
  AuditLogItem,
  AttendanceRecord,
  Leader,
  PromotionQueueItem,
  ChurchAdminAccount,
  TopLeader,
  LeaderType,
  AuthSessionUser
} from './types';

import {
  fetchMembersFromSupabase,
  saveMemberToSupabase,
  deleteMemberFromSupabase,
  fetchLeadersFromSupabase,
  saveLeaderToSupabase,
  syncLeaderAsMember,
  confirmPromotionInSupabase,
  declinePromotionInSupabase,
  deleteLeaderFromSupabase,
  mergeLeadersInSupabase,
  fetchAttendanceFromSupabase,
  saveAttendanceToSupabase,
  deleteAttendanceFromSupabase,
  getOfflineAttendance,
  flushOfflineAttendance,
  fetchChurchesFromSupabase,
  saveChurchToSupabase,
  deleteChurchFromSupabase,
  fetchChurchAdminsFromSupabase,
  saveChurchAdminToSupabase,
  deleteChurchAdminFromSupabase,
  fetchAuditLogsFromSupabase,
  saveAuditLogToSupabase,
  fetchSuperadminProfileFromSupabase,
  fetchServiceSchedulesFromSupabase,
  getStoredSession,
  saveStoredSession,
  clearStoredSession,
  signOutFromSupabase
} from './lib/supabaseService';
import { computeLateArrival, ServiceSchedule } from './utils/serviceTiming';
import { generateMemberId } from './utils/idUtils';


import { Sidebar } from './components/Sidebar';
import { Button } from './components/Button';
import { TopHeader } from './components/TopHeader';
import { MobileAppHeader } from './components/MobileAppHeader';
import { MobileBottomNav } from './components/MobileBottomNav';
import { DashboardWalkthrough, hasSeenWalkthrough, getWalkthroughStorageKey } from './components/DashboardWalkthrough';
import { ResetPasswordScreen } from './components/ResetPasswordScreen';
import { EmailVerifiedScreen } from './components/EmailVerifiedScreen';
import { useToast } from './context/ToastContext';
import { getGroupNamesForLeader, findLeaderByName } from './utils/analyticsUtils';
import { getMemberAttendanceCount } from './utils/memberStatus';
import { BillingPrompt } from './components/BillingPrompt';
import { BillingLockScreen } from './components/BillingLockScreen';
import { PaymentModal } from './components/PaymentModal';
import { rawPortal } from './lib/rawPortal';
import { getPortalToken, setPortalToken } from './lib/portalDb';
import { shouldRequestBilling } from './lib/billingAccess';
import type { BillingStatus } from '../supabase/functions/_shared/billing';

const PublicPortal = lazy(() => import('./components/PublicPortal').then(m => ({ default: m.PublicPortal })));
const DashboardOverview = lazy(() => import('./components/DashboardOverview').then(m => ({ default: m.DashboardOverview })));
const GroupOverview = lazy(() => import('./components/GroupOverview').then(m => ({ default: m.GroupOverview })));
const ChurchAdminsDirectory = lazy(() => import('./components/ChurchAdminsDirectory').then(m => ({ default: m.ChurchAdminsDirectory })));
const MemberDatabase = lazy(() => import('./components/MemberDatabase').then(m => ({ default: m.MemberDatabase })));
const NewRegistration = lazy(() => import('./components/NewRegistration').then(m => ({ default: m.NewRegistration })));
const QRScannerModal = lazy(() => import('./components/QRScannerModal').then(m => ({ default: m.QRScannerModal })));
const MemberCardModal = lazy(() => import('./components/MemberCardModal').then(m => ({ default: m.MemberCardModal })));
const AnnouncementModal = lazy(() => import('./components/AnnouncementModal').then(m => ({ default: m.AnnouncementModal })));
const AttendanceView = lazy(() => import('./components/AttendanceView').then(m => ({ default: m.AttendanceView })));
const LeaderDirectory = lazy(() => import('./components/LeaderDirectory').then(m => ({ default: m.LeaderDirectory })));
const LeaderRegistration = lazy(() => import('./components/LeaderRegistration').then(m => ({ default: m.LeaderRegistration })));
const AnalyticsView = lazy(() => import('./components/AnalyticsView').then(m => ({ default: m.AnalyticsView })));
const DatabaseSchemaView = lazy(() => import('./components/DatabaseSchemaView').then(m => ({ default: m.DatabaseSchemaView })));
const SettingsView = lazy(() => import('./components/SettingsView').then(m => ({ default: m.SettingsView })));
const CellReportsView = lazy(() => import('./components/CellReportsView').then(m => ({ default: m.CellReportsView })));
const EvangelismView = lazy(() => import('./components/EvangelismView').then(m => ({ default: m.EvangelismView })));
const LeaderHierarchyManager = lazy(() => import('./components/LeaderHierarchyManager').then(m => ({ default: m.LeaderHierarchyManager })));
const LeaderHome = lazy(() => import('./components/LeaderHome').then(m => ({ default: m.LeaderHome })));
const UsherScansCard = lazy(() => import('./components/UsherScansCard').then(m => ({ default: m.UsherScansCard })));
const ViewLoader = () => <div className="view-loader" role="status" aria-label="Loading"><span /></div>;

export default function App() {
  const toast = useToast();
  const [user, setUser] = useState<AuthSessionUser>(() => {
    const saved = getStoredSession();
    if (saved) return saved;
    return {
      id: '',
      name: '',
      role: 'Church Admin',
      church: '',
      zone: '',
      avatar: '',
      email: '',
    };
  });

  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(() => {
    return !!getStoredSession();
  });

  const [currentView, setCurrentView] = useState<ViewType>('dashboard');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('profile');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const isSuperadmin = user.role === 'Superadmin';
  const [members, setMembers] = useState<Member[]>([]);
  const handleImported = (newMembers: Member[], newLeaders: Leader[]) => {
    if (newMembers.length) setMembers(prev => [
      ...newMembers,
      ...prev.filter(existing => !newMembers.some(incoming => incoming.id === existing.id)),
    ]);
    if (newLeaders.length) {
      setLeaders(prev => [
        ...newLeaders,
        ...prev.filter(existing => !newLeaders.some(incoming => incoming.id === existing.id)),
      ]);
    }
  };
  const [churches, setChurches] = useState<ChurchBranch[]>([]);
  const [churchAdmins, setChurchAdmins] = useState<ChurchAdminAccount[]>([]);
  const [leaders, setLeaders] = useState<Leader[]>([]);
  const [promotionQueue, setPromotionQueue] = useState<PromotionQueueItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [serviceTypes, setServiceTypes] = useState<Array<{ id: string; name: string; active: boolean }>>([
    { id: 'srv-1', name: 'Sunday Service', active: true },
    { id: 'srv-2', name: 'Midweek Service', active: true },
    { id: 'srv-3', name: 'Special Service', active: true },
  ]);
  const [serviceSchedules, setServiceSchedules] = useState<ServiceSchedule[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);

  useEffect(() => {
    fetchServiceSchedulesFromSupabase()
      .then((list) => {
        if (Array.isArray(list) && list.length > 0) setServiceSchedules(list);
      })
      .catch(() => {});
  }, []);
  const [billingStatus, setBillingStatus] = useState<BillingStatus | null>(null);
  const [showPaymentModal, setShowPaymentModal] = useState(false);

  const fetchBilling = async (targetUser?: AuthSessionUser) => {
    const current = targetUser || user;
    const token = getPortalToken();
    if (shouldRequestBilling(Boolean(targetUser) || isLoggedIn, current, token)) {
      try {
        const res = await rawPortal({ action: 'billingStatus', church: current.church }, token);
        // Ignore an old response after logout or a different account signs in.
        if (getPortalToken() !== token) return;
        if (res?.error?.code === 'AUTH_REQUIRED') {
          clearStoredSession();
          setPortalToken(null);
          setBillingStatus(null);
          setShowPaymentModal(false);
          setIsLoggedIn(false);
          setCurrentView('home');
          toast.showWarning('Session expired', 'Please sign in again to continue.');
          return;
        }
        if (res?.success && res.billing) {
          setBillingStatus(res.billing);
        }
      } catch (e) {
        console.warn('Failed to load billing status', e);
      }
    } else {
      setBillingStatus(null);
    }
  };

  // Compute top leaders dynamically from live leaders in database
  const topLeaders = useMemo(() => {
    return (leaders || [])
      .filter((l): l is Leader => Boolean(l && (l.fullName || l.id)))
      .sort((a, b) => (b.downstreamCount || 0) - (a.downstreamCount || 0))
      .slice(0, 5)
      .map((l): TopLeader => ({
        id: l.id,
        name: l.fullName || 'Leader',
        initials: l.initials || (l.fullName ? l.fullName.split(' ').filter(Boolean).map(n => n[0]).join('').toUpperCase().slice(0, 2) : 'LD'),
        downstreamCount: l.downstreamCount || 0,
        branch: l.church || '',
        role: (l.leaderType || 'BSCT') as LeaderType
      }));
  }, [leaders]);

  // Data is loaded again after sign-in, because the secure server API only
  // returns full records for a signed-in admin.
  const [dataVersion, setDataVersion] = useState(0);

  // Initial Supabase Data Fetch
  useEffect(() => {
    async function loadSupabaseData() {
      setIsLoading(true);
      try {
        // Purge legacy cache keys from localStorage
        try {
          const rawSession = localStorage.getItem('gcyc_auth_session') || '';
          const rawDb = localStorage.getItem('cekb_local_portal_db_v1') || '';
          const rawCh = localStorage.getItem('cekbu_churches') || '';
          if (rawSession.toLowerCase().includes('calabar') || rawDb.toLowerCase().includes('calabar') || rawCh.toLowerCase().includes('calabar')) {
            localStorage.removeItem('gcyc_auth_session');
            localStorage.removeItem('gcyc_portal_token');
            localStorage.removeItem('cekb_local_portal_db_v1');
          }
          localStorage.removeItem('cekbu_churches');
          localStorage.removeItem('cekbu_church_admins');
        } catch (e) { }

        const [
          dbMembers,
          dbLeaders,
          dbAttendance,
          dbChurches,
          dbChurchAdmins,
          dbAuditLogs,
          dbSuperadminProfile
        ] = await Promise.all([
          fetchMembersFromSupabase(),
          fetchLeadersFromSupabase(),
          fetchAttendanceFromSupabase(),
          fetchChurchesFromSupabase(),
          fetchChurchAdminsFromSupabase(),
          fetchAuditLogsFromSupabase(),
          isLoggedIn && user.role === 'Superadmin'
            ? fetchSuperadminProfileFromSupabase(user.email)
            : Promise.resolve(null)
        ]);

        if (dbMembers && dbMembers.length > 0) setMembers(dbMembers);
        if (dbLeaders && dbLeaders.length > 0) setLeaders(dbLeaders);
        if (dbAttendance) setAttendanceRecords(dbAttendance);
        if (dbChurches && dbChurches.length > 0) {
          setChurches(dbChurches);
        }
        if (dbChurchAdmins) setChurchAdmins(dbChurchAdmins);
        if (dbAuditLogs) setAuditLogs(dbAuditLogs);
        if (dbSuperadminProfile) {
          setUser(prev => {
            if (prev.role !== 'Superadmin') return prev;
            return {
              ...prev,
              name: dbSuperadminProfile.name || prev.name,
              email: dbSuperadminProfile.email || prev.email,
              church: dbSuperadminProfile.churchName || prev.church,
              zone: dbSuperadminProfile.zone || prev.zone,
              phone: dbSuperadminProfile.phone || prev.phone,
              avatar: dbSuperadminProfile.photoUrl || prev.avatar
            };
          });
        }
        await fetchBilling(user);
      } catch (err) {
        console.error('Error loading data from Supabase:', err);
      } finally {
        setIsLoading(false);
      }
    }

    loadSupabaseData();
  }, [dataVersion]);

  // Check-ins arrive from members' own phones, so keep the signed-in
  // dashboards' attendance and member lists fresh without a manual reload.
  useEffect(() => {
    const refresh = async () => {
      if (document.visibilityState !== 'visible') return;
      const [att, mem] = await Promise.all([fetchAttendanceFromSupabase(), fetchMembersFromSupabase()]);
      if (att && att.length) {
        const pending = getOfflineAttendance().filter(p => !att.some(a => a.id === p.id));
        setAttendanceRecords([...pending, ...att]);
      }
      if (mem && mem.length) setMembers(mem);
    };
    const goOnline = async () => {
      const sent = await flushOfflineAttendance();
      if (sent) {
        toast.showSuccess('Back online', `${sent} saved check-in${sent === 1 ? '' : 's'} sent.`);
        refresh();
      }
    };
    const timer = window.setInterval(() => { goOnline(); refresh(); }, 20000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', goOnline);
    goOnline();
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  // Modals
  const [selectedMemberForCard, setSelectedMemberForCard] = useState<Member | null>(null);
  const [showAnnouncementModal, setShowAnnouncementModal] = useState(false);
  const [showWalkthrough, setShowWalkthrough] = useState(false);

  // State handlers
  const handleAddMember = (newMember: Member) => {
    setMembers(prev => [newMember, ...prev]);
    saveMemberToSupabase(newMember);

    const newLog: AuditLogItem = {
      id: `log-${Date.now()}`,
      action: `Registered attendee: ${newMember.fullName} (${newMember.id}) at ${newMember.church}`,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
      icon: 'person_add',
      user: 'Usher Station',
      church: newMember.church,
      category: 'Check-in'
    };
    setAuditLogs(prev => [newLog, ...prev]);
    saveAuditLogToSupabase(newLog);
    toast.showCheckIn(newMember.fullName, 'First-Timer Check-In');
  };

  const handleAddLeader = (newLeader: Leader) => {
    setLeaders(prev => [newLeader, ...prev]);
    // Save the leader, then make sure they also exist in the member records
    // tagged with their leader role (every leader is a member).
    saveLeaderToSupabase(newLeader).then(() => syncLeaderAsMember(newLeader)).catch(() => {});

    const newLog: AuditLogItem = {
      id: `log-${Date.now()}`,
      action: `Registered new leader: ${newLeader.fullName} (${newLeader.leaderType} - ${newLeader.cellOrPcfName})`,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
      icon: 'military_tech',
      user: 'Admin Hierarchy Station',
      church: newLeader.church,
      category: 'Leader'
    };
    setAuditLogs(prev => [newLog, ...prev]);
    saveAuditLogToSupabase(newLog);
    toast.showSuccess(`Leader Appointed!`, `${newLeader.fullName} registered as ${newLeader.leaderType} for ${newLeader.cellOrPcfName}`);
  };

  const handleConfirmPromotion = (promotionId: string) => {
    const item = promotionQueue.find(p => p.id === promotionId);
    if (item) {
      const existingLeader = leaders.find(l => l.id === item.leaderId);

      if (existingLeader) {
        // Update leader's role
        setLeaders(prev => prev.map(ldr => {
          if (ldr.id === item.leaderId) {
            const updated = { ...ldr, leaderType: item.targetRole, promotionStatus: 'Confirmed' as const };
            saveLeaderToSupabase(updated);
            return updated;
          }
          return ldr;
        }));
      } else {
        // The person was never a leader before — create their leader record now,
        // using whatever we already know from their member record.
        const source = members.find(
          m => m && (m.id === item.memberId || (m.fullName || '').toLowerCase() === (item.leaderName || '').toLowerCase())
        );
        const fullName = source?.fullName || item.leaderName || 'New Leader';
        const initials = fullName.split(' ').filter(Boolean).map(p => p[0]).join('').slice(0, 2).toUpperCase();
        const newLeader: Leader = {
          id: item.leaderId || `leader-${Date.now()}`,
          fullName,
          email: source?.email || '',
          contact: source?.phone || '',
          dob: source?.dob || '',
          location: source?.location || '',
          leaderType: item.targetRole,
          cellOrPcfName: `${fullName}'s Group`,
          church: item.church || source?.church || '',
          parentLeaderId: source?.invitedByLeaderId,
          isAppointed: true,
          downstreamCount: 0,
          promotionStatus: 'Confirmed',
          joinedDate: new Date().toISOString().slice(0, 10),
          initials,
        };
        setLeaders(prev => [newLeader, ...prev]);
        saveLeaderToSupabase(newLeader).then(() => syncLeaderAsMember(newLeader)).catch(() => {});
      }
      // Tag the person as a leader in the member records too
      setMembers(prev => prev.map(m =>
        m && (m.id === item.memberId || (m.fullName || '').toLowerCase() === (item.leaderName || '').toLowerCase())
          ? { ...m, role: 'Leader' as const }
          : m
      ));
      // Remove from queue
      setPromotionQueue(prev => prev.filter(p => p.id !== promotionId));
      confirmPromotionInSupabase(promotionId);
      // Log audit
      const newLog: AuditLogItem = {
        id: `log-${Date.now()}`,
        action: `Group Pastor confirmed promotion for ${item.leaderName} to ${item.targetRole}`,
        timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
        icon: 'verified',
        user: 'Group Pastor',
        church: item.church,
        category: 'Leader'
      };
      setAuditLogs(prev => [newLog, ...prev]);
      saveAuditLogToSupabase(newLog);
      toast.showSuccess(`Promotion Confirmed!`, `${item.leaderName} promoted to ${item.targetRole}.`);
    }
  };

  const handleDeclinePromotion = (promotionId: string) => {
    const item = promotionQueue.find(p => p.id === promotionId);
    setPromotionQueue(prev => prev.filter(p => p.id !== promotionId));
    declinePromotionInSupabase(promotionId);
    if (item) {
      const newLog: AuditLogItem = {
        id: `log-${Date.now()}`,
        action: `Group Pastor turned down the leader request for ${item.leaderName}`,
        timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
        icon: 'block',
        user: 'Group Pastor',
        church: item.church,
        category: 'Leader'
      };
      setAuditLogs(prev => [newLog, ...prev]);
      saveAuditLogToSupabase(newLog);
      toast.showSuccess('Request turned down', `${item.leaderName} stays in their current role.`);
    }
  };

  const handleConfirmAttendance = (record: AttendanceRecord) => {
    const today = new Date().toISOString().slice(0, 10);
    const targetDate = (record.date || today).slice(0, 10);

    // Prevent same-day duplicate check-in for the same member and service
    const isDuplicate = attendanceRecords.some(
      (a) =>
        a &&
        a.memberId === record.memberId &&
        (a.serviceType || '').toLowerCase() === (record.serviceType || '').toLowerCase() &&
        (a.date || '').slice(0, 10) === targetDate,
    );
    if (isDuplicate) {
      return;
    }

    const memberForRecord = members.find(
      m => m && (m.id === record.memberId || ((m.fullName || '').toLowerCase() === (record.memberName || '').toLowerCase() && (!record.church || (m.church || '').toLowerCase() === record.church.toLowerCase())))
    );
    const recordLeader = memberForRecord?.invitedByLeaderId
      ? leaders.find(l => l.id === memberForRecord.invitedByLeaderId)
      : findLeaderByName(record.leaderName || memberForRecord?.invitedBy, leaders);
    const groups = getGroupNamesForLeader(recordLeader?.id, leaders);
    const groupLabel = [groups.className, groups.cellName, groups.pcfName].filter(Boolean).join(' • ');

    let resolvedIsLate = record.isLate;
    if (typeof resolvedIsLate !== 'boolean') {
      const matchedSchedule = serviceSchedules.find(
        (s) => s && (s.name || '').trim().toLowerCase() === (record.serviceType || '').trim().toLowerCase(),
      );
      resolvedIsLate = computeLateArrival({
        checkInTime: record.timestamp,
        schedule: matchedSchedule,
      }).isLate;
    }

    const enrichedRecord: AttendanceRecord = {
      ...record,
      date: targetDate,
      isLate: resolvedIsLate,
      leaderName: record.leaderName || recordLeader?.fullName || memberForRecord?.invitedBy,
      pcfName: record.pcfName || groupLabel || 'General PCF',
    };

    saveAttendanceToSupabase(enrichedRecord);

    // Ensure member exists/is saved in that church's member database
    setMembers(prev => {
      const recMemberName = (record.memberName || '').toLowerCase();
      const existingIndex = prev.findIndex(
        m => m && (m.id === record.memberId || ((m.fullName || '').toLowerCase() === recMemberName && (!record.church || (m.church || '').toLowerCase() === record.church.toLowerCase())))
      );

      if (existingIndex >= 0) {
        const updated = [...prev];
        const existing = updated[existingIndex];
        const nextServiceCount = Math.max(
          existing.serviceCount || 0,
          getMemberAttendanceCount(existing, attendanceRecords),
        ) + 1;
        updated[existingIndex] = {
          ...existing,
          church: record.church || existing.church,
          serviceCount: nextServiceCount,
          status: nextServiceCount >= 2 ? 'General Member' : 'First Timer',
          role: existing.role === 'First Timer' && nextServiceCount >= 2 ? 'Member' : existing.role,
        };
        if (!enrichedRecord.leaderName && existing.invitedBy) {
          enrichedRecord.leaderName = existing.invitedBy;
        }
        saveMemberToSupabase(updated[existingIndex]);
        return updated;
      } else {
        const newMember: Member = {
          id: record.memberId || generateMemberId('CE'),
          fullName: record.memberName,
          phone: '+233 24 000 0000',
          role: record.memberRole || 'Member',
          occupation: 'Member',
          education: 'Tertiary',
          location: record.church || 'Korle Bu',
          church: record.church || churches[0]?.name || 'Unassigned',
          joinDate: today,
          initials: (record.memberName || 'Member').split(' ').filter(Boolean).map(n => n[0]).join('').toUpperCase().slice(0, 2) || 'MB',
          serviceCount: 1,
          foundationClass: 1,
          status: 'First Timer',
          invitedBy: record.leaderName || 'Self Check-In'
        };
        saveMemberToSupabase(newMember);
        return [newMember, ...prev];
      }
    });

    setAttendanceRecords(prev => [enrichedRecord, ...prev]);

    const newLog: AuditLogItem = {
      id: `log-${Date.now()}`,
      action: `Attendance verified: ${record.memberName} (${record.serviceType}) at ${record.church}`,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
      icon: 'how_to_reg',
      user: record.verifiedBy || 'QR Station',
      church: record.church,
      category: 'Check-in'
    };
    setAuditLogs(prev => [newLog, ...prev]);
    saveAuditLogToSupabase(newLog);
    toast.showCheckIn(record.memberName, record.serviceType);
  };

  const handleAddChurchAdmin = async (newAdmin: ChurchAdminAccount, branch?: ChurchBranch) => {
    // 1. Update and persist admin
    const newAdminEmailLower = (newAdmin.adminEmail || '').toLowerCase();
    setChurchAdmins(prev => [newAdmin, ...prev.filter(a => a && (a.adminEmail || '').toLowerCase() !== newAdminEmailLower)]);
    await saveChurchAdminToSupabase(newAdmin);

    // Ensure newly registered Church Pastor / Admin gets the step-by-step walkthrough upon entering dashboard
    try {
      localStorage.removeItem(getWalkthroughStorageKey({ email: newAdmin.adminEmail, name: newAdmin.adminName, role: 'Church Pastor' }));
      localStorage.removeItem(getWalkthroughStorageKey({ email: newAdmin.adminEmail, name: newAdmin.adminName, role: 'Church Admin' }));
    } catch {}

    // 2. Update and persist branch only if a valid church branch was provided (not a Group Pastor account)
    if (branch && newAdmin.accountRole !== 'Superadmin' && !branch.isGroup) {
      const targetBranch: ChurchBranch = branch;
      const targetBranchNameLower = (targetBranch.name || '').toLowerCase();
      setChurches(prev => {
        const exists = prev.some(c => c && (c.name || '').toLowerCase() === targetBranchNameLower);
        if (exists) {
          return prev.map(c => c && (c.name || '').toLowerCase() === targetBranchNameLower
            ? { ...c, pastor: targetBranch.pastor || c.pastor }
            : c
          );
        }
        return [...prev, targetBranch];
      });
      await saveChurchToSupabase(targetBranch);
    }

    const newLog: AuditLogItem = {
      id: `log-${Date.now()}`,
      action: `Self-registered Church Admin: ${newAdmin.adminName} for ${newAdmin.churchName}`,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
      icon: 'admin_panel_settings',
      user: 'Public Registration Gate (Security Code Verified)',
      church: newAdmin.churchName,
      category: 'System'
    };
    setAuditLogs(prev => [newLog, ...prev]);
    saveAuditLogToSupabase(newLog);
    toast.showSuccess('Church Admin Account Registered!', `${newAdmin.adminName} added for ${newAdmin.churchName}.`);
  };

  const handleAddChurch = (church: ChurchBranch, admin?: ChurchAdminAccount) => {
    setChurches(prev => [...prev, church]);
    saveChurchToSupabase(church);

    if (admin) {
      setChurchAdmins(prev => [admin, ...prev]);
      saveChurchAdminToSupabase(admin);
    }
    const newLog: AuditLogItem = {
      id: `log-${Date.now()}`,
      action: `New church branch created: ${church.name} (${church.pastor})`,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
      icon: 'add_location_alt',
      user: 'Group Pastor (Security Code Verified)',
      category: 'System'
    };
    setAuditLogs(prev => [newLog, ...prev]);
    saveAuditLogToSupabase(newLog);
    toast.showSuccess('New Church Branch Created!', `${church.name} added under Pastor ${church.pastor}.`);
  };

  // ---------------------------------------------------------------------------
  // UPDATE & DELETE HANDLERS (full CRUD across all directories)
  // ---------------------------------------------------------------------------
  const pushLog = (action: string, icon: string, category: AuditLogItem['category'], church?: string) => {
    const newLog: AuditLogItem = {
      id: `log-${Date.now()}`,
      action,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
      icon,
      user: user.name || 'Admin',
      church,
      category
    };
    setAuditLogs(prev => [newLog, ...prev]);
    saveAuditLogToSupabase(newLog);
  };

  const handleUpdateMember = (updated: Member) => {
    setMembers(prev => prev.map(m => (m.id === updated.id ? updated : m)));
    saveMemberToSupabase(updated);
    pushLog(`Updated member record: ${updated.fullName} (${updated.id})`, 'edit', 'Member', updated.church);
    toast.showSuccess('Member Updated', `${updated.fullName}'s details were saved.`);
  };

  const handleDeleteMember = (memberId: string) => {
    const target = members.find(m => m.id === memberId);
    setMembers(prev => prev.filter(m => m.id !== memberId));
    setAttendanceRecords(prev => prev.filter(r => r.memberId !== memberId));
    deleteMemberFromSupabase(memberId);
    pushLog(`Deleted member record: ${target?.fullName || memberId}`, 'person_remove', 'Member', target?.church);
    toast.showWarning('Member Deleted', `${target?.fullName || memberId} was removed from the database.`);
  };

  const handleUpdateLeader = (updated: Leader) => {
    setLeaders(prev => prev.map(l => (l.id === updated.id ? updated : l)));
    saveLeaderToSupabase(updated);
    pushLog(`Updated leader record: ${updated.fullName} (${updated.leaderType})`, 'edit', 'Leader', updated.church);
    toast.showSuccess('Leader Updated', `${updated.fullName}'s details were saved.`);
  };

  const handleDeleteLeader = (leaderId: string) => {
    const target = leaders.find(l => l.id === leaderId);
    setLeaders(prev => prev.filter(l => l.id !== leaderId));
    setPromotionQueue(prev => prev.filter(p => p.leaderId !== leaderId));
    deleteLeaderFromSupabase(leaderId);
    pushLog(`Deleted leader: ${target?.fullName || leaderId}`, 'person_remove', 'Leader', target?.church);
    toast.showWarning('Leader Deleted', `${target?.fullName || leaderId} was removed from the hierarchy.`);
  };

  const handleMergeLeaders = async (
    primaryLeader: Leader,
    duplicateLeader: Leader,
    transferredMembers: Member[],
    transferredAttendance: AttendanceRecord[],
    transferredChildLeaders: Leader[]
  ) => {
    // 1. Update leaders state: replace primary with merged, remove duplicate, update any child leaders
    setLeaders(prev =>
      prev
        .filter(l => l.id !== duplicateLeader.id)
        .map(l => {
          if (l.id === primaryLeader.id) return primaryLeader;
          const childUpdate = transferredChildLeaders.find(cl => cl.id === l.id);
          if (childUpdate) return childUpdate;
          return l;
        })
    );

    // 2. Update members state: re-route all transferred members to primary
    if (transferredMembers.length > 0) {
      const transferMap = new Map(transferredMembers.map(m => [m.id, m]));
      setMembers(prev =>
        prev.map(m => (transferMap.has(m.id) ? transferMap.get(m.id)! : m))
      );
    }

    // 3. Update attendance records state
    if (transferredAttendance.length > 0) {
      const attMap = new Map(transferredAttendance.map(a => [a.id, a]));
      setAttendanceRecords(prev =>
        prev.map(a => (attMap.has(a.id) ? attMap.get(a.id)! : a))
      );
    }

    // 4. Remove duplicate from promotion queue if present
    setPromotionQueue(prev => prev.filter(p => p.leaderId !== duplicateLeader.id));

    // 5. Persist to Supabase / Backend
    const saved = await mergeLeadersInSupabase(
      primaryLeader,
      duplicateLeader.id,
      transferredMembers,
      transferredAttendance,
      transferredChildLeaders
    );
    if (!saved) {
      toast.showError('Merge not saved', 'The server could not save this merge. Please refresh and try again.');
      return;
    }

    // 6. Audit Log
    pushLog(
      `Merged duplicate leader '${duplicateLeader.fullName}' into master record '${primaryLeader.fullName}' (${transferredMembers.length} members routed)`,
      'merge_type',
      'Leader',
      primaryLeader.church
    );

    toast.showSuccess(
      'Leaders Merged Successfully!',
      `All ${transferredMembers.length} member(s) and hierarchy links were consolidated under ${primaryLeader.fullName}.`
    );
  };

  const handleMembersMerged = (primaryId: string, duplicateId: string) => {
    const primary = members.find(m => m.id === primaryId);
    const duplicate = members.find(m => m.id === duplicateId);
    if (!primary || !duplicate) return;

    const mergedAttendance: AttendanceRecord[] = [];
    const seenPrimaryKeys = new Set<string>();
    const keyOf = (a: AttendanceRecord) =>
      `${(a.date || '').slice(0, 10)}|${(a.serviceType || 'Sunday Service').trim().toLowerCase()}`;

    // Keep primary records first
    attendanceRecords.forEach(a => {
      if (a.memberId === primaryId) {
        seenPrimaryKeys.add(keyOf(a));
        mergedAttendance.push(a);
      }
    });
    // Re-point non-conflicting duplicate attendance and keep other members untouched
    attendanceRecords.forEach(a => {
      if (a.memberId === primaryId) return;
      if (a.memberId === duplicateId) {
        const k = keyOf(a);
        if (!seenPrimaryKeys.has(k)) {
          seenPrimaryKeys.add(k);
          mergedAttendance.push({ ...a, memberId: primaryId, memberName: primary.fullName });
        }
      } else {
        mergedAttendance.push(a);
      }
    });

    const primaryVisits = mergedAttendance.filter(a => a.memberId === primaryId).length;
    const totalServices = Math.max(primaryVisits, (primary.serviceCount || 0) + (duplicate.serviceCount || 0));
    const mergedFoundation = Math.max(primary.foundationClass || 0, duplicate.foundationClass || 0);
    const mergedPrimary: Member = {
      ...primary,
      phone: primary.phone || duplicate.phone,
      email: primary.email || duplicate.email,
      dob: primary.dob || duplicate.dob,
      location: primary.location || duplicate.location,
      occupation: primary.occupation || duplicate.occupation,
      invitedBy: primary.invitedBy || duplicate.invitedBy,
      invitedByLeaderId: primary.invitedByLeaderId || duplicate.invitedByLeaderId,
      foundationClass: mergedFoundation > 0 ? mergedFoundation : (totalServices >= 2 ? 1 : primary.foundationClass),
      serviceCount: totalServices,
      status: totalServices >= 2 ? 'General Member' : primary.status,
      joinDate:
        primary.joinDate && duplicate.joinDate
          ? (duplicate.joinDate < primary.joinDate ? duplicate.joinDate : primary.joinDate)
          : (primary.joinDate || duplicate.joinDate),
    };

    setAttendanceRecords(mergedAttendance);
    setMembers(prev =>
      prev
        .filter(m => m.id !== duplicateId)
        .map(m => (m.id === primaryId ? mergedPrimary : m))
    );
    pushLog(
      `Merged duplicate member '${duplicate.fullName}' (${duplicateId}) into '${primary.fullName}' (${primaryId})`,
      'merge_type',
      'Member',
      primary.church
    );
  };

  const handleUpdateChurch = (updated: ChurchBranch) => {
    setChurches(prev => prev.map(c => (c.id === updated.id ? updated : c)));
    saveChurchToSupabase(updated);
    pushLog(`Updated church branch: ${updated.name} (${updated.pastor})`, 'edit_location_alt', 'System', updated.name);
    toast.showSuccess('Branch Updated', `${updated.name} details were saved.`);
  };

  const handleDeleteChurch = async (churchId: string): Promise<boolean> => {
    const target = churches.find(c => c.id === churchId);
    const result = await deleteChurchFromSupabase(
      churchId,
      undefined,
      user?.role === 'Superadmin' ? 'Superadmin' : undefined,
      target?.name,
    );
    if (!result.success) {
      toast.showError('Church deletion failed', errorText(result.error, 'The church and its records were not deleted.'));
      return false;
    }

    setChurches(prev => prev.filter(c => c.id !== churchId));
    pushLog(`Deleted church branch: ${target?.name || churchId}`, 'domain_disabled', 'System', target?.name);
    toast.showSuccess('Branch deleted', `${target?.name || churchId} and its associated records were removed.`);
    return true;
  };

  const handleUpdateChurchAdmin = (updated: ChurchAdminAccount) => {
    setChurchAdmins(prev => prev.map(a => (a.id === updated.id ? updated : a)));
    saveChurchAdminToSupabase(updated);
    pushLog(`Updated church admin account: ${updated.adminName} (${updated.churchName})`, 'manage_accounts', 'System', updated.churchName);
    toast.showSuccess('Admin Updated', `${updated.adminName}'s account was saved.`);
  };

  const handleDeleteChurchAdmin = (adminId: string) => {
    const target = churchAdmins.find(a => a.id === adminId);
    setChurchAdmins(prev => prev.filter(a => a.id !== adminId));
    if (target?.adminEmail) deleteChurchAdminFromSupabase(target.adminEmail);
    pushLog(`Deleted church admin account: ${target?.adminName || adminId}`, 'person_off', 'Security', target?.churchName);
    toast.showWarning('Admin Deleted', `${target?.adminName || adminId} no longer has portal access.`);
  };

  const handleUpdateAttendance = (updated: AttendanceRecord) => {
    setAttendanceRecords(prev => prev.map(r => (r.id === updated.id ? updated : r)));
    saveAttendanceToSupabase(updated);
    pushLog(`Updated attendance entry for ${updated.memberName} (${updated.serviceType})`, 'edit_calendar', 'Check-in', updated.church);
    toast.showSuccess('Attendance Updated', `${updated.memberName}'s entry was saved.`);
  };

  const handleDeleteAttendance = (recordId: string) => {
    const target = attendanceRecords.find(r => r.id === recordId);
    setAttendanceRecords(prev => prev.filter(r => r.id !== recordId));
    deleteAttendanceFromSupabase(recordId);
    pushLog(`Deleted attendance entry for ${target?.memberName || recordId}`, 'event_busy', 'Check-in', target?.church);
    toast.showWarning('Attendance Entry Deleted', `${target?.memberName || recordId}'s check-in was removed.`);
  };

  const handleLogout = () => {
    clearStoredSession();
    signOutFromSupabase();
    setBillingStatus(null);
    setShowPaymentModal(false);
    setIsLoggedIn(false);
    setCurrentView('home');
    toast.showInfo('Signed Out', 'You have been signed out successfully.');
  };

  const handleLoginSuccess = (newUserSession: AuthSessionUser) => {
    saveStoredSession(newUserSession);
    setUser(newUserSession);
    setIsLoggedIn(true);
    setCurrentView('dashboard');
    setDataVersion(v => v + 1);
    fetchBilling(newUserSession);
    if (!hasSeenWalkthrough(newUserSession)) {
      setShowWalkthrough(true);
    }
    toast.showSuccess(
      `Signed In as ${newUserSession.role}`,
      `Welcome, ${newUserSession.name}.${newUserSession.church ? ` Assigned to ${newUserSession.church}.` : ''}`
    );
  };

  // Render Public Portal if not logged in or viewing public views
  // Password reset link landing page
  const resetToken = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('reset_token')
    : null;
  if (resetToken) {
    return (
      <ResetPasswordScreen
        token={resetToken}
        onDone={() => {
          window.history.replaceState({}, '', window.location.pathname);
          window.location.reload();
        }}
      />
    );
  }

  // Email confirmation link landing page
  const emailVerifiedStatus = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('email_verified')
    : null;
  if (emailVerifiedStatus === 'verified' || emailVerifiedStatus === 'expired' || emailVerifiedStatus === 'invalid') {
    return (
      <EmailVerifiedScreen
        status={emailVerifiedStatus}
        onContinue={() => {
          window.history.replaceState({}, '', window.location.pathname);
          window.location.reload();
        }}
      />
    );
  }

  useEffect(() => {
    if (isLoggedIn && user && !hasSeenWalkthrough(user)) {
      setShowWalkthrough(true);
    }
  }, [isLoggedIn, user?.email, user?.role, user?.name]);

  // Render Public Portal if not logged in or viewing public views
  if (!isLoggedIn) {
    return (
      <Suspense fallback={<ViewLoader />}>
      <PublicPortal
        members={members}
        churches={churches}
        leaders={leaders}
        churchAdmins={churchAdmins}
        attendanceRecords={attendanceRecords}
        serviceTypes={serviceTypes}
        onLoginSuccess={handleLoginSuccess}
        onAddMember={handleAddMember}
        onUpdateMember={handleUpdateMember}
        onAddLeader={handleAddLeader}
        onAddChurchAdmin={handleAddChurchAdmin}
        onConfirmAttendance={handleConfirmAttendance}
      />
      </Suspense>
    );
  }

  if (user?.role === 'Leader') {
    return (
      <Suspense fallback={<ViewLoader />}>
        <LeaderHome
          user={user}
          leaders={leaders}
          members={members}
          attendance={attendanceRecords}
          onLogout={handleLogout}
          onAddMember={handleAddMember}
        />
      </Suspense>
    );
  }

  if ((user?.role as string) === 'Usher') {
    return (
      <div className="min-h-screen bg-slate-50">
        <div className="px-4 py-2.5 bg-blue-700 text-white space-y-2">
          <div className="flex justify-end">
            <Button variant="inverse" onClick={() => setShowWalkthrough(true)}>
              <span className="material-symbols-outlined">school</span>
              <span>Watch Step-by-Step Walkthrough</span>
            </Button>
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">Signed in as {user.name}</div>
              <div className="text-xs opacity-90 truncate">{user.church} · You've scanned {(attendanceRecords || []).filter(a => a?.verifiedBy === `${user.name} (QR Scanner)` && (a.date || '').slice(0, 10) === new Date().toISOString().slice(0, 10)).length} today</div>
            </div>
            <Button variant="inverse" onClick={handleLogout}><span className="material-symbols-outlined">logout</span> Log out</Button>
          </div>
        </div>
        <Suspense fallback={<ViewLoader />}>
        <QRScannerModal
          members={members}
          attendance={attendanceRecords}
          serviceTypes={serviceTypes}
          user={user}
          onConfirmAttendance={handleConfirmAttendance}
          onClose={() => {}}
          onLogout={handleLogout}
          onStartWalkthrough={() => setShowWalkthrough(true)}
          onNavigate={() => {}}
        />
        </Suspense>
        <DashboardWalkthrough
          isOpen={showWalkthrough}
          user={user}
          onClose={() => setShowWalkthrough(false)}
        />
      </div>
    );
  }

  return (
    <div className="dashboard-shell flex h-screen bg-background overflow-hidden font-body text-foreground antialiased selection:bg-primary selection:text-primary-foreground">

      {/* Navigation Sidebar */}
      <Sidebar
        currentView={currentView}
        user={user}
        members={members}
        attendanceRecords={attendanceRecords}
        churches={churches}
        churchAdmins={churchAdmins}
        leaders={leaders}
        onNavigate={setCurrentView}
        settingsTab={settingsTab}
        onNavigateSettingsTab={(tab) => {
          setSettingsTab(tab);
          setCurrentView('settings');
        }}
        onLogout={handleLogout}
        onStartWalkthrough={() => setShowWalkthrough(true)}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
      />

      {/* Main Container */}
      <div className="dashboard-workspace flex-1 md:ml-64 flex flex-col h-full overflow-hidden relative">

        {/* Mobile App Native Header Bar */}
        <MobileAppHeader
          currentView={currentView}
          user={user}
          onNavigate={setCurrentView}
          onOpenMobileMenu={() => setIsMobileSidebarOpen(true)}
          onLogout={handleLogout}
        />

        {/* Desktop Top Header Navigation */}
        <div className="hidden md:block">
          <TopHeader
            currentView={currentView}
            user={user}
            members={members}
            auditLogs={auditLogs}
            onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
            onNavigate={setCurrentView}
            onSelectMemberForCard={setSelectedMemberForCard}
            onOpenAnnouncement={() => setShowAnnouncementModal(true)}
            onStartWalkthrough={() => setShowWalkthrough(true)}
          />
        </div>

        {/* View Router */}
        <main className="dashboard-main flex-1 min-h-0 overflow-y-auto pb-6 md:pb-8 relative">
          {billingStatus?.due && !billingStatus?.locked && !billingStatus?.exempt && (user?.role === 'Church Admin' || user?.role === 'Church Pastor') && (
            <div className="px-4 md:px-8 pt-4">
              <BillingPrompt
                billing={billingStatus}
                churchName={user?.church || ''}
                onPay={() => setShowPaymentModal(true)}
              />
            </div>
          )}

          <AnimatePresence mode="wait">
            <motion.div
              key={currentView}
              initial={{ opacity: 0, x: -16, y: 8 }}
              animate={{ opacity: 1, x: 0, y: 0 }}
              exit={{ opacity: 0, x: 16, y: -8 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="h-full"
            >
             <Suspense fallback={<ViewLoader />}>
              {currentView === 'dashboard' && (
                <DashboardOverview
                  user={user}
                  topLeaders={topLeaders}
                  members={members}
                  leaders={leaders}
                  churches={churches}
                  churchAdmins={churchAdmins}
                  attendanceRecords={attendanceRecords}
                  serviceTypes={serviceTypes}
                  onNavigate={setCurrentView}
                  onSelectMemberForCard={setSelectedMemberForCard}
                  onUpdateServiceTypes={setServiceTypes}
                  onImported={handleImported}
                  onMembersMerged={handleMembersMerged}
                />
              )}
              {currentView === 'dashboard' && (
                <div className="px-4 md:px-8 pb-8">
                  <UsherScansCard attendance={attendanceRecords} church={user?.role === 'Superadmin' ? undefined : user?.church} />
                </div>
              )}

              {currentView === 'group_overview' && (
                <GroupOverview
                  churches={churches}
                  churchAdmins={churchAdmins}
                  auditLogs={auditLogs}
                  members={members}
                  leaders={leaders}
                  attendanceRecords={attendanceRecords}
                  onNavigate={setCurrentView}
                  onOpenAnnouncement={() => setShowAnnouncementModal(true)}
                  onAddChurch={handleAddChurch}
                  onUpdateChurch={handleUpdateChurch}
                  onDeleteChurch={handleDeleteChurch}
                  onUpdateChurchAdmin={handleUpdateChurchAdmin}
                  onDeleteChurchAdmin={handleDeleteChurchAdmin}
                  onImported={handleImported}
                />
              )}

              {currentView === 'church_admins_directory' && (
                <ChurchAdminsDirectory
                  churchAdmins={churchAdmins}
                  onNavigate={setCurrentView}
                  onUpdateChurchAdmin={handleUpdateChurchAdmin}
                  onDeleteChurchAdmin={handleDeleteChurchAdmin}
                />
              )}

              {currentView === 'leaders' && (
                <LeaderDirectory
                  leaders={leaders}
                  promotionQueue={promotionQueue}
                  user={user}
                  churches={churches}
                  members={members}

                  onConfirmPromotion={handleConfirmPromotion}
                  onDeclinePromotion={handleDeclinePromotion}
                  onNavigate={setCurrentView}
                  onUpdateLeader={handleUpdateLeader}
                  onDeleteLeader={handleDeleteLeader}
                  attendance={attendanceRecords}
                  onMergeLeaders={handleMergeLeaders}
                />
              )}

              {currentView === 'leader_registration' && (
                <LeaderRegistration
                  leaders={leaders}
                  members={members}
                  churches={churches}
                  onAddLeader={handleAddLeader}
                  onNavigate={setCurrentView}
                />

              )}

              {currentView === 'members' && (
                <MemberDatabase
                  members={members}
                  leaders={leaders}
                  attendanceRecords={attendanceRecords}
                  user={user}
                  churches={churches}
                  onNavigate={setCurrentView}
                  onSelectMemberForCard={setSelectedMemberForCard}
                  onUpdateMember={handleUpdateMember}
                  onDeleteMember={handleDeleteMember}
                />
              )}

              {currentView === 'register' && (
                <NewRegistration
                  members={members}
                  leaders={leaders}
                  churches={churches}
                  serviceTypes={serviceTypes}
                  onAddMember={handleAddMember}
                  onNavigate={setCurrentView}
                  onSelectMemberForCard={setSelectedMemberForCard}
                />
              )}

              {(currentView === 'attendance' || currentView === 'reports') && (
                <AttendanceView
                  attendanceRecords={attendanceRecords}
                  user={user}
                  churches={churches}
                  members={members}
                  leaders={leaders}
                  onConfirmAttendance={handleConfirmAttendance}
                  serviceTypes={serviceTypes}
                  onNavigate={setCurrentView}
                  onUpdateAttendance={handleUpdateAttendance}
                  onDeleteAttendance={handleDeleteAttendance}
                  onClearTodayAttendance={() => setAttendanceRecords(prev => prev.filter(r => r.date && r.date !== new Date().toISOString().slice(0, 10)))}
                />
              )}


              {currentView === 'hierarchy' && user?.role !== 'Superadmin' && (
                <LeaderHierarchyManager church={user.church} leaders={leaders} members={members} attendance={attendanceRecords} canEdit={user.role === 'Church Pastor'} onUpdateLeader={handleUpdateLeader} />
              )}

              {currentView === 'qr_scanner' && user?.role !== 'Superadmin' && user?.role !== 'Church Pastor' && (
                <QRScannerModal
                  members={members}
                  attendance={attendanceRecords}
                  serviceTypes={serviceTypes}
                  user={user}
                  onConfirmAttendance={handleConfirmAttendance}
                  onClose={() => setCurrentView('dashboard')}
                  onStartWalkthrough={() => setShowWalkthrough(true)}
                  onNavigate={setCurrentView}
                />

              )}

              {currentView === 'cell_reports' && (
                <CellReportsView user={user} churches={churches} onNavigate={setCurrentView} />
              )}

              {currentView === 'evangelism' && (
                <EvangelismView
                  user={user}
                  leaders={leaders}
                  members={members}
                  churches={churches}
                  onAddMember={handleAddMember}
                />
              )}

              {currentView === 'analytics' && (
                <AnalyticsView
                  user={user}
                  members={members}
                  churches={churches}
                  attendanceRecords={attendanceRecords}
                  leaders={leaders}
                  onNavigate={setCurrentView}
                  onAddAuditLog={(log) => setAuditLogs(prev => [log, ...prev])}
                />
              )}

              {(currentView === 'settings' || currentView === 'database_schema') && (
                <SettingsView
                  user={user}
                  churches={churches}
                  churchAdmins={churchAdmins}
                  members={members}
                  leaders={leaders}
                  attendanceRecords={attendanceRecords}
                  auditLogs={auditLogs}
                  serviceTypes={serviceTypes}
                  onUpdateServiceTypes={setServiceTypes}
                  settingsTab={settingsTab}
                  onAddAuditLog={(log) => setAuditLogs(prev => [log, ...prev])}
                  onUpdateUser={(updated) => setUser(prev => ({ ...prev, ...updated }))}
                />
              )}
             </Suspense>
            </motion.div>
          </AnimatePresence>
        </main>

        {/* Mobile Native Bottom Navigation Bar */}
        <MobileBottomNav
          currentView={currentView}
          user={user}
          onNavigate={setCurrentView}
          onOpenAnnouncementModal={() => setShowAnnouncementModal(true)}
        />

      </div>

      {/* Global Modals */}
      <Suspense fallback={null}>
      <AnimatePresence>
        {selectedMemberForCard && (
          <MemberCardModal
            key="member-card-modal"
            member={selectedMemberForCard}
            onClose={() => setSelectedMemberForCard(null)}
          />
        )}

        {showAnnouncementModal && (
          <AnnouncementModal
            key="announcement-modal"
            churches={churches}
            onClose={() => setShowAnnouncementModal(false)}
            onAddAuditLog={(log) => setAuditLogs(prev => [log, ...prev])}
          />
        )}
      </AnimatePresence>
      </Suspense>

      <DashboardWalkthrough
        isOpen={showWalkthrough}
        user={user}
        currentView={currentView}
        onNavigate={setCurrentView}
        onClose={() => setShowWalkthrough(false)}
      />

      {/* Full-Screen Lock Screen when Church Subscription is overdue past grace days */}
      {billingStatus?.locked && !billingStatus?.exempt && (user?.role === 'Church Admin' || user?.role === 'Church Pastor') && (
        <BillingLockScreen
          billing={billingStatus}
          churchName={user?.church || ''}
          onPay={() => setShowPaymentModal(true)}
          onLogout={handleLogout}
          onRefresh={() => fetchBilling(user)}
        />
      )}

      {/* Mobile Money Payment Modal */}
      {billingStatus && showPaymentModal && (
        <PaymentModal
          billing={billingStatus}
          churchName={user?.church || ''}
          isOpen={showPaymentModal}
          onClose={() => setShowPaymentModal(false)}
          onSuccess={async () => {
            await fetchBilling(user);
            toast.showSuccess(
              'Subscription Paid',
              `Payment confirmed! Access unlocked for ${billingStatus.periodLabel || billingStatus.period}.`
            );
          }}
        />
      )}

    </div>
  );
}
