'use client';

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Memo, updateMemo, mergeMemos, updateMemosOrder } from '@/lib/storage';
import { memoDateRole } from '@/lib/memo/planner';

import ConfirmModal from './ConfirmModal';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragEndEvent,
  DragOverlay,
  defaultDropAnimationSideEffects,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

interface MemoListProps {
  memos: Memo[];
  onDelete: (id: string) => void;
  onRefresh: () => void;
  focusedNoteId?: string;
  onCloseNote?: () => void;
  onCreateTask?: (memo: Memo) => void;
  userId?: string;
}

export function reorderVisibleMemos(
  allMemos: Memo[],
  visibleMemos: Memo[],
  activeId: string,
  overId: string
): Memo[] {
  const oldIndex = visibleMemos.findIndex((memo) => memo.id === activeId);
  const newIndex = visibleMemos.findIndex((memo) => memo.id === overId);

  if (oldIndex === -1 || newIndex === -1) {
    return allMemos;
  }

  const visibleIds = new Set(visibleMemos.map((memo) => memo.id));
  const reorderedVisibleMemos = arrayMove(visibleMemos, oldIndex, newIndex);
  let visibleIndex = 0;

  return allMemos.map((memo) => {
    if (!visibleIds.has(memo.id)) return memo;
    const nextMemo = reorderedVisibleMemos[visibleIndex];
    visibleIndex += 1;
    return nextMemo;
  });
}

export default function MemoList({ memos, onDelete, onRefresh, userId, focusedNoteId, onCloseNote, onCreateTask }: MemoListProps) {
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [folderFilter, setFolderFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activeMemo, setActiveMemo] = useState<Memo | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const expandedMemo = memos.find((memo) => memo.id === (expandedId ?? focusedNoteId));
  const setExpandedMemo = (memo: Memo | null) => {
    setExpandedId(memo?.id ?? null);
    if (!memo) onCloseNote?.();
  };
  const [showMergeConfirm, setShowMergeConfirm] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const tagLabels = new Map<string, string>();
  for (const memo of memos) {
    for (const label of memo.tags.map((tag) => tag.trim()).filter(Boolean)) {
      const key = label.toLowerCase();
      if (!tagLabels.has(key)) tagLabels.set(key, label);
    }
  }
  const hasUntagged = memos.some((memo) => !memo.tags.some((tag) => tag.trim()));
  const activeTag = tagFilter === '' ? (hasUntagged ? '' : null) : tagFilter && tagLabels.has(tagFilter) ? tagFilter : null;
  const tags = [...tagLabels].sort(([, a], [, b]) => a.localeCompare(b, 'ko'));
  const folders = [...new Set(memos.flatMap((memo) => memo.folder ? [memo.folder] : []))].sort((a, b) => a.localeCompare(b, 'ko'));
  const activeFolder = folders.includes(folderFilter) ? folderFilter : '';
  const filteredMemos = React.useMemo(() => {
    const query = searchQuery.toLowerCase().trim();
    return memos.filter((memo) => {
      if (activeFolder && memo.folder !== activeFolder) return false;
      const keys = memo.tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean);
      if (activeTag === '' && keys.length > 0) return false;
      if (activeTag && !keys.includes(activeTag)) return false;
      if (query.startsWith('#')) return keys.some((tag) => tag.includes(query.slice(1)));
      return !query || memo.content.toLowerCase().includes(query)
        || keys.some((tag) => tag.includes(query)) || !!memo.folder?.toLowerCase().includes(query);
    });
  }, [memos, activeFolder, activeTag, searchQuery]);

  const selectTag = (tag: string | null) => {
    setTagFilter(tag);
    setSelectedIds([]);
    setEditingId(null);
  };

  const handleSelect = React.useCallback((id: string) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  }, []);

  const confirmMerge = async () => {
    await mergeMemos(selectedIds, userId);
    setSelectedIds([]);
    setShowMergeConfirm(false);
    onRefresh();
  };

  const handleDragEnd = React.useCallback(async (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveMemo(null);

    if (!over || active.id === over.id) return;
    const reorderedMemos = reorderVisibleMemos(memos, filteredMemos, String(active.id), String(over.id));
    if (reorderedMemos === memos) return;
    await updateMemosOrder(reorderedMemos.map((memo, index) => ({ ...memo, order: index })), userId);
    onRefresh();
  }, [filteredMemos, memos, userId, onRefresh]);

  return (
    <div className="w-full space-y-4">
      <div className="notes-toolbar sticky z-30 flex flex-col items-start justify-between gap-2.5 border-b border-[var(--border-subtle)] py-3 font-sans md:flex-row md:items-center">
        <div className="flex w-full min-w-0 flex-col gap-2 md:w-auto">
          <div role="group" aria-label="노트 태그" className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto p-1">
            <button className="planner-button" aria-pressed={activeTag === null} onClick={() => selectTag(null)}>모든 노트</button>
            {tags.map(([key, label]) => (
              <button className="planner-button planner-memo-text" aria-pressed={activeTag === key} onClick={() => selectTag(key)} key={key}>#{label}</button>
            ))}
            {hasUntagged && <button className="planner-button" aria-pressed={activeTag === ''} onClick={() => selectTag('')}>태그 없음</button>}
          </div>
          {selectedIds.length >= 2 && (
            <button onClick={() => setShowMergeConfirm(true)} className="w-full md:w-auto px-5 py-2 rounded-full text-[9px] md:text-[10px] font-black bg-purple-600 text-white shadow-xl hover:bg-purple-700 transition-all uppercase tracking-widest italic border border-purple-400/30">
              노트 {selectedIds.length}개 합치기
            </button>
          )}
        </div>
        <div className="relative w-full md:w-56 md:shrink-0">
          <input type="text" aria-label="노트 검색" placeholder="제목, 본문, #태그 검색" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pr-3 pl-9 text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/15" />
          <svg aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--text-muted)]" xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        </div>
        {folders.length > 0 && (
          <select className="planner-input w-full min-w-0 md:w-auto md:max-w-44" aria-label="폴더 필터" value={activeFolder}
            onChange={(event) => {
              setFolderFilter(event.target.value);
              setSelectedIds([]);
              setEditingId(null);
            }}>
            <option value="">모든 폴더</option>
            {folders.map((folder) => <option key={folder} value={folder}>{folder}</option>)}
          </select>
        )}
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={(e) => setActiveMemo(memos.find(m => m.id === e.active.id) || null)}
        onDragCancel={() => setActiveMemo(null)} onDragEnd={handleDragEnd}>
        <SortableContext items={filteredMemos.map((memo) => memo.id)} strategy={rectSortingStrategy}>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {filteredMemos.length === 0 && <p className="col-span-full p-3 text-sm text-[var(--text-muted)]">표시할 노트가 없습니다.</p>}
            {filteredMemos.map((memo) => (
              <SortableKnowledgeCard key={memo.id} memo={memo} isSelected={selectedIds.includes(memo.id)} isEditing={editingId === memo.id}
                onSelect={() => handleSelect(memo.id)} onEdit={() => setEditingId(memo.id)} onCancelEdit={() => setEditingId(null)}
                onDelete={onDelete} onRefresh={onRefresh} onExpand={() => setExpandedMemo(memo)} userId={userId} />
            ))}
          </div>
        </SortableContext>
      {mounted && createPortal(
        <DragOverlay dropAnimation={{ sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: '0.5' } } }) }}>
          {activeMemo ? (
            <div className="w-[clamp(300px,90vw,400px)] pointer-events-none select-none">
              <KnowledgeCard memo={activeMemo} isSelected={selectedIds.includes(activeMemo.id)} isEditing={false} onSelect={() => {}} onEdit={() => {}} onCancelEdit={() => {}} onDelete={() => {}} onRefresh={() => {}} onExpand={() => {}} isOverlay />
            </div>
          ) : null}
        </DragOverlay>,
        document.body
      )}
      </DndContext>

      {expandedMemo && mounted && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-200" style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', transform: 'translateZ(0)' }} onClick={() => setExpandedMemo(null)}>
          <div role="dialog" aria-modal="true" aria-label="노트 내용" className="bg-[var(--bg-card)] w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-2xl shadow-2xl border border-[var(--border-subtle)] p-6 md:p-10" onClick={e => e.stopPropagation()}
            onKeyDown={(event) => { if (event.key === 'Escape') setExpandedMemo(null); }}>
            <div className="flex justify-between items-center mb-6 md:mb-8">
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold text-[var(--accent)]">{memoDateRole(expandedMemo) ? expandedMemo.targetDate : "노트"}</span>
                {expandedMemo.folder && <span className="text-[9px] md:text-[10px] font-bold text-[var(--accent)] bg-[var(--accent)]/10 px-2.5 py-1 rounded-full border border-[var(--accent)]/20 flex items-center gap-1.5 uppercase tracking-widest">{expandedMemo.folder}</span>}
              </div>
              <button autoFocus aria-label="노트 닫기" onClick={() => setExpandedMemo(null)} className="planner-icon-button">×</button>
            </div>
            {onCreateTask && <button className="planner-button mb-5" onClick={() => {
              setExpandedMemo(null);
              onCreateTask(expandedMemo);
            }}>이 노트에서 할 일 만들기</button>}
            <div className="text-[var(--text-primary)]">
              <MiniMarkdown content={expandedMemo.content} />
            </div>
            <div className="flex flex-wrap gap-1.5 mt-8 pt-6 border-t border-[var(--border-subtle)]">
              {expandedMemo.tags.map(tag => <span key={tag} className="text-[8px] md:text-[9px] font-black text-[var(--accent)]/60 bg-[var(--accent)]/5 px-2 py-1 rounded-lg border border-[var(--accent)]/10 uppercase tracking-widest">#{tag}</span>)}
            </div>
          </div>
        </div>,
        document.body
      )}

      <ConfirmModal isOpen={showMergeConfirm} title="노트를 합칠까요?" message={`선택한 노트 ${selectedIds.length}개를 하나로 합칩니다.`} onConfirm={confirmMerge} onCancel={() => setShowMergeConfirm(false)} confirmText="합치기" variant="warning" />
    </div>
  );
}

interface KnowledgeCardProps {
  memo: Memo;
  isSelected: boolean;
  isEditing: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onCancelEdit: () => void;
  onDelete: (id: string) => void;
  onRefresh: () => void;
  onExpand: () => void;
  dragHandleProps?: Record<string, unknown>;
  isOverlay?: boolean;
  userId?: string;
}

function SortableKnowledgeCard(props: KnowledgeCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: props.memo.id });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.3 : 1, zIndex: isDragging ? 100 : 1 };
  return <div ref={setNodeRef} style={style}><KnowledgeCard {...props} dragHandleProps={{ ...attributes, ...listeners }} /></div>;
}

function MiniMarkdown({ content }: { content: string }) {
  const lines = content.split('\n');
  return (
    <div className="planner-memo-text space-y-1.5 md:space-y-2 text-[var(--text-primary)] text-[13px] md:text-sm leading-relaxed font-medium">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (trimmed === '---') return <div key={i} className="h-[1px] w-full bg-[var(--border-subtle)] my-3 md:my-4" />;
        if (trimmed.startsWith('# ')) return <h1 key={i} className="text-xl md:text-2xl font-black text-[var(--text-primary)] mt-5 mb-3">{trimmed.slice(2)}</h1>;
        if (trimmed.startsWith('## ')) return <h2 key={i} className="text-lg md:text-xl font-black text-[var(--text-primary)] mt-4 mb-2">{trimmed.slice(3)}</h2>;
        if (trimmed.startsWith('### ')) return <h3 key={i} className="text-base md:text-lg font-black text-[var(--text-primary)] mt-3 mb-1.5">{trimmed.slice(4)}</h3>;
        const boldRegex = /\*\*(.*?)\*\*/g;
        const parts = []; let lastIndex = 0; let match;
        while ((match = boldRegex.exec(line)) !== null) {
          if (match.index > lastIndex) parts.push(line.substring(lastIndex, match.index));
          parts.push(<strong key={match.index} className="font-black text-[var(--text-primary)] underline decoration-[var(--accent)]/30">{match[1]}</strong>);
          lastIndex = boldRegex.lastIndex;
        }
        if (lastIndex < line.length) parts.push(line.substring(lastIndex));
        const isList = /^[*-]\s/.test(line);
        return <p key={i} className={`${isList ? 'pl-4 relative' : ''} min-h-[1.2em]`}>{isList && <span className="absolute left-0 text-[var(--accent)] font-black">•</span>}{parts.length > 0 ? parts : (line || '\u00A0')}</p>;
      })}
    </div>
  );
}

function KnowledgeCard({ memo, isSelected, isEditing, onSelect, onEdit, onCancelEdit, onDelete, onRefresh, onExpand, dragHandleProps, isOverlay, userId }: KnowledgeCardProps) {
  const [editContent, setEditContent] = useState(memo.content);
  const [editFolder, setEditFolder] = useState(memo.folder ?? "");
  const [editDate, setEditDate] = useState(memoDateRole(memo) ? memo.targetDate : '');
  const [editTags, setEditTags] = useState(memo.tags.join(', '));
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const isLong = memo.content.split('\n').length > 10;

  useEffect(() => {
    if (isEditing && textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
    }
  }, [isEditing, editContent]);

  const handleEditStart = () => {
    setEditContent(memo.content);
    setEditFolder(memo.folder ?? '');
    setEditDate(memoDateRole(memo) ? memo.targetDate : '');
    setEditTags(memo.tags.join(', '));
    onEdit();
  };

  const handleUpdate = async () => {
    if (!editContent.trim()) return;
    await updateMemo(memo.id, { 
      content: editContent.trim(), 
      folder: editFolder.trim() || undefined,
      ...(editDate ? { targetDate: editDate } : {}),
      ...(editTags === memo.tags.join(', ') ? {} : {
        tags: [...new Set(editTags.split(',').map((tag) => tag.trim().replace(/^#/, '')).filter(Boolean))],
      }),
      planner: { ...memo.planner, kind: 'note', dateRole: editDate ? 'record' : undefined },
    }, userId);
    onCancelEdit();
    onRefresh();
  };



  const getCategoryColor = (cat: string) => {
    switch (cat) {
      case 'GAME_DESIGN': return 'bg-purple-500';
      case 'VAULT': return 'bg-rose-500';
      case 'THOUGHT': return 'bg-amber-500';
      default: return 'bg-zinc-400';
    }
  };

  return (
    <div className={`group relative flex min-h-36 flex-col overflow-hidden rounded-xl border bg-[var(--bg-card)] transition-colors ${isSelected ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/15' : 'border-[var(--border-subtle)]'} ${isEditing ? 'z-20' : ''} ${isOverlay ? 'shadow-2xl ring-4 ring-[var(--accent)]/30' : ''}`}>
      <div className={`absolute top-0 left-0 w-1 md:w-1.5 h-full ${getCategoryColor(memo.category)} opacity-40`} />
      <div className={`absolute top-0 right-0 p-2 md:p-3 flex items-center gap-0.5 z-10 ${isEditing ? 'hidden' : ''}`}>
        <div className="flex items-center gap-0.5 opacity-100 transition-all mr-1 md:opacity-0 md:hover:opacity-100 md:focus-within:opacity-100">
          <button onClick={handleEditStart} aria-label="Edit" className="p-2 text-zinc-400 hover:text-[var(--accent)] transition-colors"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg></button>
          <button onClick={() => onDelete(memo.id)} aria-label="Delete" className="p-2 text-zinc-400 hover:text-rose-500 transition-colors"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/></svg></button>
        </div>
        {dragHandleProps && <button type="button" {...dragHandleProps} aria-label="노트 이동" className="touch-none cursor-grab p-1.5 text-[var(--text-muted)] hover:text-[var(--accent)]"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="12" r="1"/><circle cx="9" cy="5" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="19" r="1"/></svg></button>}
      </div>
      <div className="p-5 md:p-6 flex flex-col flex-grow">
        <div className="flex justify-between items-center mb-4 md:mb-5 min-h-[20px] md:min-h-[24px]">
          <div className="flex items-center gap-2 md:gap-2.5">
            <input type="checkbox" checked={isSelected} onChange={onSelect} className="w-3.5 h-3.5 md:w-4 md:h-4 rounded-full border-[var(--border-subtle)] text-[var(--accent)] focus:ring-[var(--accent)] cursor-pointer bg-transparent" />
            <span className="text-xs font-semibold text-[var(--accent)]">{memoDateRole(memo) ? memo.targetDate : '노트'}</span>
          </div>
        </div>
        {isEditing ? (
          <div className="space-y-3 md:space-y-4 flex-grow flex flex-col">
            <div className="flex flex-wrap gap-2">
              <input className="planner-input min-w-0" placeholder="폴더" aria-label="폴더" value={editFolder} onChange={(event) => setEditFolder(event.target.value)} />
              <input className="planner-input min-w-0" aria-label="기록 날짜" type="date" value={editDate} onChange={(event) => setEditDate(event.target.value)} />
            </div>
            <label className="grid gap-1.5 text-sm">
              <span>태그</span>
              <input className="planner-input w-full min-w-0" placeholder="예: 수업, 프로젝트" value={editTags}
                onChange={(event) => setEditTags(event.target.value)} />
            </label>
            <textarea ref={textareaRef} value={editContent} onChange={(e) => setEditContent(e.target.value)} className="w-full p-3 md:p-4 text-xs md:text-sm bg-[var(--bg-input)] text-[var(--text-primary)] border border-[var(--accent)]/20 rounded-xl md:rounded-2xl outline-none focus:ring-4 focus:ring-[var(--accent)]/10 resize-none font-medium flex-grow shadow-inner" autoFocus />
            <div className="flex gap-2 justify-end pb-1 md:pb-2">
              <button onClick={onCancelEdit} className="px-3 md:px-4 py-1.5 text-[9px] md:text-[10px] font-black uppercase text-zinc-500 hover:text-zinc-700">취소</button>
              <button onClick={handleUpdate} className="px-4 md:px-5 py-1.5 md:py-2 text-[9px] md:text-[10px] font-black uppercase bg-purple-600 text-white rounded-lg md:rounded-xl hover:scale-105 transition-all shadow-lg">저장</button>
            </div>
          </div>
        ) : (
          <>
            <div className={`relative ${isLong ? 'max-h-[200px] md:max-h-[240px] overflow-hidden' : ''}`}><MiniMarkdown content={memo.content} />{isLong && <div className="absolute bottom-0 left-0 w-full h-12 md:h-16 bg-gradient-to-t from-[var(--bg-card)] to-transparent" />}</div>
            {!isOverlay && <button onClick={onExpand} className="mt-3 self-start text-sm font-medium text-[var(--accent)] underline">노트 열기</button>}
            <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
              {[...new Set(memo.tags)].map((tag) => <span key={tag} className="planner-note-tag">#{tag}</span>)}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
