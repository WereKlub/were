import type React from "react";
import type { Viewport } from "next";
import { Space_Grotesk, Inter } from "next/font/google";
import { rootMetadata } from "@/lib/site-metadata";
import "./globals.css";
import { ThemeProvider } from "@/components/ui/theme-provider";
import { Analytics } from "@vercel/analytics/react";
import { TranslationProvider } from "@/lib/contexts/TranslationContext";
import { NavigationSettingsProvider } from "@/lib/contexts/NavigationSettingsContext";
import { CartProvider } from "@/components/merch/cart/cart-context";
import { FacebookPixel } from "@/components/ui/FacebookPixel";
import {
  getNavigationSettings,
  getHomepageThemeSettings,
  getShippingSettings,
} from "@/lib/sanity/queries";
import { ButtonThemeProvider } from "@/lib/contexts/ThemeContext";
import { getServerLocale } from "@/lib/i18n/server-locale";

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-space-grotesk",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

export const metadata = rootMetadata;

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [navSettings, themeSettings, shippingSettings, locale] =
    await Promise.all([
      getNavigationSettings(),
      getHomepageThemeSettings(),
      getShippingSettings(),
      getServerLocale(),
    ]);
  return (
    <html
      lang={locale}
      suppressHydrationWarning
      className={`${spaceGrotesk.variable} ${inter.variable} bg-background`}
    >
      <body className="font-sans antialiased flex flex-col min-h-screen">
        <FacebookPixel />
        <ThemeProvider>
          <ButtonThemeProvider
            primaryButtonColor={themeSettings.primaryButtonColor}
          >
            <NavigationSettingsProvider
              showBlogInNavigation={navSettings.showBlogInNavigation}
              showBoutiqueInNavigation={navSettings.showBoutiqueInNavigation}
              showAboutInNavigation={navSettings.showAboutInNavigation ?? false}
              showAgencyInNavigation={
                navSettings.showAgencyInNavigation ?? false
              }
            >
              <TranslationProvider initialLanguage={locale}>
                <CartProvider
                  initialShippingCost={shippingSettings.defaultShippingCost}
                >
                  <main className="grow">{children}</main>
                </CartProvider>
              </TranslationProvider>
            </NavigationSettingsProvider>
          </ButtonThemeProvider>
        </ThemeProvider>
        <Analytics />
      </body>
    </html>
  );
}
