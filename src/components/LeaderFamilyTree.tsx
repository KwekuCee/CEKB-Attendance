import React, { useState } from 'react';
import type { LeaderAttendanceNode } from '../utils/analyticsUtils';

interface LeaderFamilyTreeProps {
  roots: LeaderAttendanceNode[];
  title?: string;
  subtitle?: string;
  emptyMessage?: string;
}

const ROLE_BADGE: Record<string, string> = {
  'Church Coordinator': 'bg-slate-900 text-white',
  'PCF Leader': 'bg-blue-600 text-white',
  'Cell Leader': 'bg-emerald-600 text-white',
  BSCT: 'bg-amber-100 text-amber-900 border border-amber-200',
};

const TreeBranch: React.FC<{ node: LeaderAttendanceNode; depth: number }> = ({ node, depth }) => {
  const [expanded, setExpanded] = useState(depth < 2);
  const hasChildren = (node.children || []).length > 0;

  return (
    <div className={depth > 0 ? 'ml-4 md:ml-7 pl-3 md:pl-4 border-l-2 border-slate-200 mt-2.5' : ''}>
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-xs hover:border-blue-300 transition-colors">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                aria-label={expanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
                className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">
                  {expanded ? 'expand_more' : 'chevron_right'}
                </span>
              </button>
            ) : (
              <span className="w-7 h-7 rounded-lg bg-slate-50 text-slate-400 flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[16px]">person</span>
              </span>
            )}

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-sm text-slate-900 truncate">{node.name}</span>
                <span
                  className={`text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                    ROLE_BADGE[node.role] || 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {node.role}
                </span>
              </div>
              <p className="text-xs text-slate-500 truncate mt-0.5">
                {node.groupName || 'General Fellowship'}
                {hasChildren
                  ? ` · ${node.children.length} direct sub-leader${node.children.length === 1 ? '' : 's'}`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 text-xs shrink-0">
            <div className="px-2.5 py-1 rounded-xl bg-slate-50 border border-slate-100 text-center">
              <span className="block text-[10px] font-bold uppercase text-slate-400">Members</span>
              <strong className="font-extrabold text-slate-900 tabular-nums">
                {node.groupMembers}
              </strong>
            </div>
            <div className="px-2.5 py-1 rounded-xl bg-blue-50 border border-blue-100 text-center">
              <span className="block text-[10px] font-bold uppercase text-blue-600">Total Att.</span>
              <strong className="font-extrabold text-blue-900 tabular-nums">
                {node.groupTotal}
              </strong>
            </div>
            <div className="px-2.5 py-1 rounded-xl bg-emerald-50 border border-emerald-100 text-center">
              <span className="block text-[10px] font-bold uppercase text-emerald-600">Today</span>
              <strong className="font-extrabold text-emerald-900 tabular-nums">
                {node.groupToday}
              </strong>
            </div>
          </div>
        </div>
      </div>

      {hasChildren && expanded && (
        <div className="space-y-1">
          {node.children.map((child) => (
            <TreeBranch key={child.id} node={child} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  );
};

export const LeaderFamilyTree: React.FC<LeaderFamilyTreeProps> = ({
  roots,
  title = 'Leader Family Tree (PCF → Cell → BSCT)',
  subtitle = 'Rolled-up membership and attendance across every level of leadership.',
  emptyMessage = 'No leader hierarchy records available yet.',
}) => {
  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h3 className="font-headline font-bold text-base text-slate-900">{title}</h3>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] font-bold">
          <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white">PCF</span>
          <span className="text-slate-400">→</span>
          <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white">Cell</span>
          <span className="text-slate-400">→</span>
          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200">
            BSCT
          </span>
        </div>
      </div>

      {roots.length === 0 ? (
        <p className="text-sm text-slate-500 py-6 text-center">{emptyMessage}</p>
      ) : (
        <div className="space-y-3">
          {roots.map((root) => (
            <TreeBranch key={root.id} node={root} depth={0} />
          ))}
        </div>
      )}
    </div>
  );
};
