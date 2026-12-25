// 세션 옮기기에서 주고받는 것 (packages/host-protocol)

/** 세션 옮기기: 파일 묶음의 크기 (글·그 밖) */
export interface TransferFileStats {
  count: number;
  bytes: number;
  textCount: number;
  textBytes: number;
  binaryCount: number;
  binaryBytes: number;
  largest: Array<{ path: string; size: number; binary: boolean }>;
}

/** 세션 옮기기: 내보내기 전에 보여 줄 계획 */
export interface SessionExportPlan {
  sessionFile: string;
  cwd: string;
  name?: string;
  /** 세션 기록 줄 수 */
  entries: number;
  sessionBytes: number;
  cwdExists: boolean;
  project:
    | {
        kind: "git";
        root: string;
        /** 저장소 안에서 작업 폴더의 위치 ("" = 맨 위) */
        subdir: string;
        head: string;
        branch?: string;
        /** origin 주소 (계정·토큰은 뺀 것) */
        remote?: string;
        hasRemotes: boolean;
        /** push하지 않은 커밋 수 */
        unpushed: number;
        /** 커밋하지 않은 변경 파일 수 */
        changed: number;
        /** git이 무시하지 않는 새 파일 */
        untracked: TransferFileStats;
        /** 저장소 기록 전체의 크기 (전체 기록 담기) */
        historyBytes: number;
        skipped: string[];
      }
    | ({ kind: "files"; truncated: boolean; skipped: string[] } & TransferFileStats)
    | { kind: "none" };
}

export interface SessionExportOptions {
  sessionFile: string;
  /** 작업 폴더에서 담을 것: git은 all(변경·새 파일), 폴더는 all(모든 파일)·text(글 파일만), none은 세션 기록만 */
  content: "all" | "text" | "none";
  /** git: 저장소 기록 전체를 담는다 (받는 PC가 원격에 닿지 않을 때) */
  fullHistory?: boolean;
  /** 주면 AES-256-GCM으로 암호화한다 */
  password?: string;
}

/** 세션 묶음의 요약 (내보낸 결과, 가져오기 전 확인) */
export interface SessionBundleSummary {
  encrypted: boolean;
  createdAt: number;
  sourcePlatform: string;
  sourceCwd: string;
  /** 보낸 PC의 작업 폴더(git이면 저장소) 이름. 받을 폴더 이름의 기본값 */
  folderName: string;
  name?: string;
  entries: number;
  project:
    | { kind: "git"; subdir: string; branch?: string; head: string; remote?: string; full: boolean; bundle: boolean; patch: boolean; untracked: number }
    | { kind: "files"; files: number }
    | { kind: "none" };
  /** 담지 않은 파일 (비밀일 수 있는 파일 등) */
  skipped: string[];
  bytes: number;
}

export interface SessionImportResult {
  sessionFile: string;
  cwd: string;
  /** 사람이 알아야 할 일 (적용 못 한 변경, 담지 않은 파일 등) */
  notes: string[];
}
