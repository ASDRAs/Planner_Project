import { isSupabaseConfigured, supabase } from '../supabase';
import { ClassificationResult } from './types';
import { Memo } from '../storage';

export interface TrainingLogEntry {
  id: string;
  rawInput: string;
  predictedCategory: string;
  predictedFolder?: string;
  predictedTags: string[];
  predictedTargetDate: string[];
  predictedConfidence?: number;

  finalCategory: string;
  finalFolder?: string;
  finalTags: string[];
  finalTargetDate: string;

  userId?: string;
  diffFlags: {
    categoryChanged: boolean;
    folderChanged: boolean;
    dateChanged: boolean;
  };
}

export async function saveTrainingLog(predicted: ClassificationResult, finalMemo: Memo, userId?: string): Promise<void> {
  if (typeof window === 'undefined') return;
  if (!isSupabaseConfigured) return;
  if (!userId) return;

  const diffFlags = {
    categoryChanged: predicted.category !== finalMemo.category,
    folderChanged: predicted.folder !== finalMemo.folder,
    dateChanged: !(predicted.targetDates || []).includes(finalMemo.targetDate),
  };

  const logEntry: TrainingLogEntry = {
    id: crypto.randomUUID(),
    rawInput: predicted.rawInput,
    predictedCategory: predicted.category,
    predictedFolder: predicted.folder,
    predictedTags: predicted.tags || [],
    predictedTargetDate: predicted.targetDates || [],
    predictedConfidence: predicted.confidence,
    finalCategory: finalMemo.category,
    finalFolder: finalMemo.folder,
    finalTags: finalMemo.tags || [],
    finalTargetDate: finalMemo.targetDate,
    userId,
    diffFlags
  };

  try {
    void Promise.resolve(supabase.from('training_logs').insert([logEntry]))
      .then(({ error }) => {
        if (error) {
          console.warn("[TrainingLog] Server log insertion failed:", error.message);
        }
      })
      .catch((error: unknown) => {
        console.warn("[TrainingLog] Server log insertion failed:", error);
      });
  } catch (e) {
    console.warn("Failed to save training log", e);
  }
}
