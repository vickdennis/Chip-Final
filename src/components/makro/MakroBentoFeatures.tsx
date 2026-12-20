import React, { useState } from 'react';
import { Zap } from 'lucide-react';
import { NfcMotionGrid } from './NfcMotionGrid';

export const MakroBentoFeatures: React.FC<{ onAction?: () => void }> = ({ onAction }) => {
  const [activeChipType, setActiveChipType] = useState<'metal' | 'pvc'>('metal');

  return (
    <section className="py-20 md:py-28 bg-[#FAFAFA] dark:bg-[#0A0B0E] transition-colors">
      <div className="max-w-7xl mx-auto px-6 sm:px-8">
        
        {/* Section Header */}
        <div className="max-w-2xl mb-14 sm:mb-18">
          <div className="inline-flex items-center gap-2 bg-neutral-100 dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 rounded-full px-3 py-1 mb-4">
            <span className="w-2 h-2 rounded-full bg-[#16a34a]"></span>
            <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
              Hardware + Software Ecosystem
            </span>
          </div>
          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-neutral-950 dark:text-white tracking-tight leading-tight">
            Designed for modern professionals who make every handshake count.
          </h2>
          <p className="mt-4 text-base sm:text-lg text-neutral-600 dark:text-neutral-400">
            Eliminate wasted paper business cards and clunky link trees. One contactless tap or dynamic URL shares your entire brand, booking schedule, and portfolio.
          </p>
        </div>

        {/* Bento Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8">
          
          {/* Bento Card 1: Full width - NFC Tap Speed & Antenna Technology */}
          <div className="lg:col-span-12 bg-white dark:bg-[#12141B] rounded-3xl p-7 sm:p-9 border border-neutral-200/80 dark:border-neutral-800 flex flex-col justify-between shadow-sm hover:shadow-md transition-shadow">
            <div>
              <div className="flex items-center justify-between mb-4">
                <div className="w-10 h-10 rounded-2xl bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center text-neutral-900 dark:text-white">
                  <Zap className="w-5 h-5 text-[#16a34a] dark:text-[#16a34a]" />
                </div>
                <div className="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-800 p-1 rounded-full text-xs">
                  <button
                    onClick={() => setActiveChipType('metal')}
                    className={`px-3 py-1 rounded-full font-medium transition-all cursor-pointer ${
                      activeChipType === 'metal'
                        ? 'bg-white dark:bg-neutral-700 text-neutral-950 dark:text-white shadow-xs'
                        : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    Metal RFID
                  </button>
                  <button
                    onClick={() => setActiveChipType('pvc')}
                    className={`px-3 py-1 rounded-full font-medium transition-all cursor-pointer ${
                      activeChipType === 'pvc'
                        ? 'bg-white dark:bg-neutral-700 text-neutral-950 dark:text-white shadow-xs'
                        : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    Matte PVC
                  </button>
                </div>
              </div>

              <h3 className="text-2xl font-bold text-neutral-950 dark:text-white tracking-tight mb-2">
                Sub-10ms Contactless NFC Hardware
              </h3>
              <p className="text-sm sm:text-base text-neutral-600 dark:text-neutral-400 max-w-xl mb-6">
                Our cards feature high-frequency NTAG216 microchips with multi-layer ferrite shielding. Tap against any modern iPhone or Android to trigger your profile in under 10 milliseconds without any app installed.
              </p>

              {/* Tilted Motion Grid - Replaces static graphic with video-reference dynamic motion */}
              <div className="mt-2">
                <NfcMotionGrid activeChipType={activeChipType} />
              </div>
            </div>

            <div className="mt-6 pt-5 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-xs text-neutral-500">
              <span>Universal iOS & Android compatibility</span>
              <span className="font-mono">Instant browser launch</span>
            </div>
          </div>

        </div>

      </div>
    </section>
  );
};
