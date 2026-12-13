export type SnapLayout =
  | "maximize"
  | "restore"
  | "left-half"
  | "right-half"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

export interface DesktopWindowState {
  maximized: boolean;
  fullscreen: boolean;
}

export type AccountStatus = "signed-out" | "signed-in" | "checking" | "error" | "disabled";

export interface AccountState {
  supported: boolean;
  status: AccountStatus;
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  organization?: string | null;
  error?: string | null;
}

export type UpdateChannel = "stable" | "beta";

export interface UpdateState {
  status: "idle" | "disabled" | "checking" | "available" | "downloading" | "downloaded" | "error";
  supported: boolean;
  version: string | null;
  progress: number | null;
  error: string | null;
  releaseNotes: string | null;
  currentVersion: string;
  channel?: UpdateChannel;
}

export interface CodeAtlasDesktopBridge {
  isDesktop: true;
  platform: string;
  nativeCaption?: boolean;
  pickFolder: () => Promise<string | null>;
  version: () => Promise<string>;
  menuAction: (action: string) => Promise<unknown>;
  applyTheme?: (theme: "light" | "dark") => Promise<boolean>;
  openInEditor?: (path: string, line?: number) => Promise<boolean>;
  update?: {
    check: () => Promise<UpdateState>;
    install: () => Promise<UpdateState>;
    current: () => Promise<UpdateState>;
    setChannel?: (channel: UpdateChannel) => Promise<UpdateState>;
    onState: (callback: (state: UpdateState) => void) => () => void;
  };
  /** Optional real account provider; absent means honestly disabled. */
  account?: {
    current: () => Promise<AccountState>;
    signIn?: () => Promise<AccountState>;
    signOut?: () => Promise<AccountState>;
    onState?: (callback: (state: AccountState) => void) => () => void;
  };
  window: {
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<boolean>;
    close: () => Promise<void>;
    isMaximized: () => Promise<boolean>;
    systemMenu?: () => Promise<void>;
    snap?: (layout: SnapLayout) => Promise<boolean>;
    onState: (callback: (state: DesktopWindowState) => void) => () => void;
  };
}

declare global {
  interface Window {
    codeAtlasDesktop?: CodeAtlasDesktopBridge;
  }
}

export {};
