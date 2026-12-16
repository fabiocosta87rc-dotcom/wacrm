import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages, getTranslations } from 'next-intl/server';
import { Inter } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import { ThemeProvider } from "@/hooks/use-theme";
import { ThemedToaster } from "@/components/themed-toaster";
import {
  DEFAULT_MODE,
  DEFAULT_THEME,
  MODE_STORAGE_KEY,
  MODES,
  STORAGE_KEY,
  THEME_IDS,
} from "@/lib/themes";

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Metadata");
  return {
    ...metadata,
    description: t("description"),
  };
}

const metadata: Metadata = {
  title: {
    default: "CRM EpilExpress",
    template: "%s — CRM EpilExpress",
  },
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: [{ url: "/icon.png", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
  // Installed (home-screen) app: full screen, no browser bar. Needed on
  // iOS for Web Push, which only works in an installed web app.
  appleWebApp: {
    capable: true,
    title: "CRM",
    // "default" keeps the page below the iOS status bar. With
    // "black-translucent" the header slid under the clock/notch because
    // the layout has no safe-area padding.
    statusBarStyle: "default",
  },
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
};

export const viewport: Viewport = {
  themeColor: "#020617",
  colorScheme: "dark light",
  // Android: the on-screen keyboard shrinks the page instead of covering
  // the chat composer.
  interactiveWidget: "resizes-content",
};

// Inline boot script — runs before React hydrates so the user's
// chosen accent (data-theme) AND mode (data-mode) are on the <html>
// element before first paint. Without this every page load flashes
// the server-rendered defaults for a frame before the React tree
// mounts and applies the picked values.
//
// Kept dependency-free (no imports, no JSX) — must be a string the
// browser can run as a single <script>. Knowledge of valid ids is
// sourced from the THEME_IDS / MODES constants so adding one doesn't
// silently break the boot path.
// Phones with Chrome "Desktop site" on (Samsung large screens, or a user
// toggle — it also applies inside the Android app) lay the page out ~980px
// wide and ignore the viewport meta, so every text renders tiny. Detect a
// touch device whose layout viewport is much wider than its screen and
// scale the root font-size (the whole UI is in rem) back to a readable
// size. Deliberately NOT CSS `zoom`: zoom also multiplies `vh` lengths,
// which pushed the h-screen shell (and the chat composer) off-screen.
// The screen width is taken along the current orientation — on iOS
// `screen.width` is always the portrait width, so a landscape iPhone
// must not be mistaken for desktop mode.
const PHONE_DESKTOP_MODE_SCRIPT = `
(function(){
  function fit(){
    try{
      var d=document.documentElement, w=window.innerWidth;
      var o=(screen.orientation&&screen.orientation.type)||"";
      var land=o?o.indexOf("landscape")===0:(window.orientation===90||window.orientation===-90);
      var a=Math.min(screen.width,screen.height), b=Math.max(screen.width,screen.height);
      var s=land?b:a;
      if(navigator.maxTouchPoints>0 && a>0 && a<900 && w>s*1.25){
        d.style.fontSize=Math.min(16*w/s,48).toFixed(1)+"px";
        d.setAttribute("data-desktop-fit","1");
      } else if(d.hasAttribute("data-desktop-fit")){
        d.style.fontSize=""; d.removeAttribute("data-desktop-fit");
      }
    }catch(e){}
  }
  fit();
  window.addEventListener("orientationchange",function(){ setTimeout(fit,300); });
  window.addEventListener("resize",fit);
})();
`;

const THEME_BOOT_SCRIPT = `
(function(){
  var d = document.documentElement;
  try {
    var THEME_KEY = ${JSON.stringify(STORAGE_KEY)};
    var THEME_DEFAULT = ${JSON.stringify(DEFAULT_THEME)};
    var THEMES = ${JSON.stringify(THEME_IDS)};
    var savedTheme = localStorage.getItem(THEME_KEY);
    d.dataset.theme = THEMES.indexOf(savedTheme) !== -1 ? savedTheme : THEME_DEFAULT;

    var MODE_KEY = ${JSON.stringify(MODE_STORAGE_KEY)};
    var MODE_DEFAULT = ${JSON.stringify(DEFAULT_MODE)};
    var MODES = ${JSON.stringify(MODES)};
    var savedMode = localStorage.getItem(MODE_KEY);
    d.dataset.mode = MODES.indexOf(savedMode) !== -1 ? savedMode : MODE_DEFAULT;
  } catch (_e) {
    d.dataset.theme = ${JSON.stringify(DEFAULT_THEME)};
    d.dataset.mode = ${JSON.stringify(DEFAULT_MODE)};
  }
})();
`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const messages = await getMessages();

  return (
    <html
      lang={locale}
      data-theme={DEFAULT_THEME}
      data-mode={DEFAULT_MODE}
      className={`${inter.variable} h-full antialiased`}
      // The `theme-boot` script below rewrites `data-theme` and
      // `data-mode` on <html> from localStorage before React hydrates,
      // so for any non-default choice the client DOM intentionally
      // differs from the server-rendered defaults. suppressHydration-
      // Warning silences the expected mismatch — it only applies to
      // this element's own attributes, so genuine mismatches in
      // children still surface.
      suppressHydrationWarning
    >
      <head>
        <Script
          id="theme-boot"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }}
        />
        <Script
          id="phone-desktop-mode-fit"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: PHONE_DESKTOP_MODE_SCRIPT }}
        />
      </head>
      <body className="min-h-full bg-background text-foreground font-sans">
        <NextIntlClientProvider messages={messages} locale={locale}>
          <ThemeProvider>
            {children}
            <ThemedToaster />
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
