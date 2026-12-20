import React from 'react';
import { ArrowRight, Zap } from 'lucide-react';
import { NfcMotionGrid } from './NfcMotionGrid';

interface MakroHeroProps {
  onGetStarted: () => void;
  onExploreCards?: () => void;
}

export const MakroHero: React.FC<MakroHeroProps> = ({ onGetStarted, onExploreCards }) => {

  return (
    <section className="relative pt-8 pb-20 md:pt-14 md:pb-28 overflow-hidden bg-[#FAFAFA] dark:bg-[#0A0B0E] transition-colors">
      {/* Full-Screen Tilted Motion Grid Backdrop (8 Columns across entire viewport) */}
      <NfcMotionGrid variant="fullscreen" />

      {/* Cinematic Contrast Scrims for Text Legibility & Depth */}
      <div className="absolute inset-0 bg-gradient-to-r from-[#FAFAFA]/95 via-[#FAFAFA]/85 to-transparent dark:from-[#0A0B0E]/95 dark:via-[#0A0B0E]/85 dark:to-transparent lg:w-3/5 pointer-events-none z-[1]" />
      <div className="absolute inset-0 bg-radial-[at_20%_40%] from-[#FAFAFA]/90 via-[#FAFAFA]/60 to-transparent dark:from-[#0A0B0E]/90 dark:via-[#0A0B0E]/60 dark:to-transparent pointer-events-none z-[1]" />
      <div className="absolute top-0 inset-x-0 h-28 bg-gradient-to-b from-[#FAFAFA] via-[#FAFAFA]/70 to-transparent dark:from-[#0A0B0E] dark:via-[#0A0B0E]/70 dark:to-transparent pointer-events-none z-[1]" />
      <div className="absolute bottom-0 inset-x-0 h-36 bg-gradient-to-t from-[#FAFAFA] via-[#FAFAFA]/85 to-transparent dark:from-[#0A0B0E] dark:via-[#0A0B0E]/85 dark:to-transparent pointer-events-none z-[1]" />

      <div className="w-full max-w-7xl lg:max-w-none lg:min-h-[calc(100dvh-5rem)] mx-auto px-6 sm:px-8 lg:px-12 xl:px-16 relative z-10 flex flex-col justify-between">
        
        {/* Top Hero Layout: Text & CTA on Left, Floating Metrics HUD on Right */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center min-h-[580px] lg:min-h-[calc(100dvh-9rem)]">
          
          {/* Left Column: Headlines & Action */}
          <div className="lg:col-span-8 xl:col-span-7 flex flex-col justify-center space-y-7 z-10">
            
            {/* Category Pill Badge with Icon */}
            <div className="inline-flex items-center gap-2 self-start bg-neutral-100/90 dark:bg-neutral-900/90 backdrop-blur-md border border-neutral-200/80 dark:border-neutral-800 rounded-full px-3.5 py-1.5 shadow-2xs">
              <span className="w-5 h-5 rounded-full bg-[#16a34a] flex items-center justify-center text-neutral-950">
                <Zap className="w-3 h-3 fill-current text-neutral-950" />
              </span>
              <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-200 tracking-tight">
                Smart NFC Cards &amp; Ultimate Link-in-Bio
              </span>
            </div>

            {/* Main Headline */}
            <h1 className="text-5xl sm:text-6xl lg:text-[68px] font-extrabold tracking-[-0.04em] text-neutral-950 dark:text-white leading-[1.04]">
              One tap to connect.
              <br />
              <span className="text-neutral-950 dark:text-white">
                Your entire world.
              </span>
            </h1>

            {/* Subtitle */}
            <p className="text-lg sm:text-xl text-neutral-600 dark:text-neutral-300 font-normal leading-relaxed max-w-lg">
              Ditch paper business cards forever. Share your verified digital portfolio, contact info, and booking links instantly with a physical NFC tap or one sleek bio link.
            </p>

            {/* Action Row & Social Proof */}
            <div className="pt-2 flex flex-wrap items-center gap-5 sm:gap-6">
              {/* Primary Pill Button with Lime Arrow Circle */}
              <button
                onClick={onGetStarted}
                className="group flex items-center gap-3 pl-2 pr-6 py-2 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-neutral-950 hover:opacity-90 active:scale-[0.98] transition-all duration-200 shadow-md cursor-pointer"
              >
                <div className="w-10 h-10 rounded-full bg-[#16a34a] text-white flex items-center justify-center group-hover:translate-x-0.5 transition-transform duration-200 shadow-xs">
                  <ArrowRight className="w-5 h-5 -rotate-45 group-hover:rotate-0 transition-transform duration-200 stroke-[2.5]" />
                </div>
                <span className="text-base font-semibold tracking-tight whitespace-nowrap">
                  Claim your handle
                </span>
              </button>

              {/* Secondary Button: Browse Cards */}
              <button
                onClick={() => {
                  const shopEl = document.getElementById('shop');
                  if (shopEl) {
                    shopEl.scrollIntoView({ behavior: 'smooth' });
                  } else if (onExploreCards) {
                    onExploreCards();
                  }
                }}
                className="px-5 py-3 rounded-full border border-neutral-300/90 dark:border-neutral-700/90 bg-white/60 dark:bg-neutral-900/60 backdrop-blur-md text-sm font-semibold text-neutral-900 dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              >
                Browse NFC Cards
              </button>

              {/* Solopreneur Social Proof */}
              <div className="flex items-center gap-3 pt-1 sm:pt-0">
                <div className="flex -space-x-2.5">
                  <div className="inline-block h-9 w-9 rounded-full ring-2 ring-white dark:ring-neutral-950 overflow-hidden bg-neutral-200 dark:bg-neutral-800 shrink-0">
                    <img
                      className="w-full h-full object-cover object-[50%_18%]"
                      src="/assets/aistudio/IMG_4122_16592321.jpeg"
                      alt="CHIP NG executive member"
                    />
                  </div>
                  <div className="inline-block h-9 w-9 rounded-full ring-2 ring-white dark:ring-neutral-950 overflow-hidden bg-neutral-200 dark:bg-neutral-800 shrink-0">
                    <img
                      className="w-full h-full object-cover object-[50%_18%]"
                      src="/assets/aistudio/b92fad1d-e4df-4e9a-b3e5-cf19fa2f5381_9d2b70bf.jpeg"
                      alt="CHIP NG founder member"
                    />
                  </div>
                  <div className="inline-block h-9 w-9 rounded-full ring-2 ring-white dark:ring-neutral-950 overflow-hidden bg-neutral-200 dark:bg-neutral-800 shrink-0">
                    <img
                      className="w-full h-full object-cover object-[50%_28%] scale-125"
                      src="/assets/aistudio/b0a8adf8-8e4d-4db0-9c7f-efd805181087_abedf72d.jpeg"
                      alt="CHIP NG business leader"
                    />
                  </div>
                  <div className="inline-block h-9 w-9 rounded-full ring-2 ring-white dark:ring-neutral-950 overflow-hidden bg-neutral-200 dark:bg-neutral-800 shrink-0">
                    <img
                      className="w-full h-full object-cover object-[50%_30%] scale-[1.4]"
                      src="/assets/aistudio/243e95f0-ea79-49b1-8dc5-25cf02a6feb4_6f491c12.jpeg"
                      alt="CHIP NG creator member"
                    />
                  </div>
                </div>
                <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 leading-tight">
                  <span className="font-semibold text-neutral-900 dark:text-white block">
                    Trusted by 25,000+
                  </span>
                  professionals &amp; creators
                </div>
              </div>
            </div>

          </div>

          {/* Right Column: Open viewport area showcasing full-screen contactless motion animation */}
          <div className="lg:col-span-4 xl:col-span-5 hidden lg:block pointer-events-none" />

        </div>

      </div>
    </section>
  );
};
