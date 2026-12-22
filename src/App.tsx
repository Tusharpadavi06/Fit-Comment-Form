/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect } from 'react';
import { FileText, History, Users } from 'lucide-react';
import { FormTab } from './components/FormTab';
import { ManageModelsTab } from './components/ManageModelsTab';
import { HistoryTab } from './components/HistoryTab';
import { ModelResponseView } from './components/ModelResponseView';
import { StandalonePhotoZoomView } from './components/StandalonePhotoZoomView';
import { GoogleSheetsSetupModal } from './components/GoogleSheetsSetupModal';
import { Toaster } from './components/ui/sonner';
import { supabase } from './lib/supabase';
import soieHeaderBanner from './assets/images/soie_models_group_banner_1796794031126.jpg';

const HEADER_MARQUEE_PHOTOS = [
  {
    id: 'p1',
    src: '/assets/aistudio/image_341e39d6.png',
    widthClass: 'w-[104px] md:w-[132px]',
    imgClass: 'object-[18%_15%]',
    alt: 'SOIE Printed Bra Model',
  },
  {
    id: 'p2',
    src: '/assets/aistudio/image_05ab6c85.png',
    widthClass: 'w-[108px] md:w-[136px]',
    imgClass: 'object-[50%_18%]',
    alt: 'SOIE Coral Bra Model',
  },
  {
    id: 'p3',
    src: '/assets/aistudio/image_57f94eb2.png',
    widthClass: 'w-[104px] md:w-[132px]',
    imgClass: 'object-[22%_48%]',
    alt: 'SOIE Panty Collection Model',
  },
  {
    id: 'p4',
    src: '/assets/aistudio/image_4c6477d8.png',
    widthClass: 'w-[112px] md:w-[140px]',
    imgClass: 'object-[48%_14%] scale-105',
    alt: 'SOIE Teal Lace Set Model',
  },
  {
    id: 'p5',
    src: '/assets/aistudio/image_a0253546.png',
    widthClass: 'w-[106px] md:w-[134px]',
    imgClass: 'object-[22%_16%]',
    alt: 'SOIE Minimizer Bra Model',
  },
  {
    id: 'p6',
    src: '/assets/aistudio/image_0b28a0d2.png',
    widthClass: 'w-[164px] md:w-[204px]',
    imgClass: 'object-[50%_20%] scale-[1.03]',
    alt: 'SOIE Printed Bralettes Group',
  },
  {
    id: 'p7',
    src: '/assets/aistudio/image_88425836.png',
    widthClass: 'w-[106px] md:w-[134px]',
    imgClass: 'object-[50%_14%] scale-105',
    alt: 'SOIE White Resort Model',
  },
  {
    id: 'p8',
    src: '/assets/aistudio/image_33fad2d8.png',
    widthClass: 'w-[156px] md:w-[196px]',
    imgClass: 'object-[50%_14%]',
    alt: 'SOIE Red Lingerie Trio',
  },
  {
    id: 'p9',
    src: '/assets/aistudio/image_85099104.png',
    widthClass: 'w-[178px] md:w-[224px]',
    imgClass: 'object-[50%_18%]',
    alt: 'SOIE Studio Fit Collection',
  },
];

export default function App() {
  const [activeTab, setActiveTab] = useState('form');
  const [modelPool, setModelPool] = useState<any[]>([]);
  const [loadingModels, setLoadingModels] = useState(true);
  const [urlVersion, setUrlVersion] = useState(0);

  // Function to handle navigating to edit a submission
  const handleEditSubmission = (submissionId: string, round: string) => {
    // Update URL without full reload
    const url = new URL(window.location.href);
    url.searchParams.set('mode', 'edit');
    url.searchParams.set('submissionId', submissionId);
    url.searchParams.set('round', round);
    window.history.pushState({}, '', url);
    
    // Increment version to force remount of FormTab
    setUrlVersion(v => v + 1);
    
    // Switch to form tab
    setActiveTab('form');
  };

  // Always open a fresh, blank Fit Request Form (never stick on a previous edit/round)
  const handleOpenNewForm = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('mode');
    url.searchParams.delete('submissionId');
    url.searchParams.delete('round');
    window.history.replaceState({}, '', url);
    setUrlVersion(v => v + 1);
    setActiveTab('form');
  };

  // Fetch model pool once at app level with local cache
  const fetchModelPool = async (updatedData?: any[]) => {
    if (updatedData && Array.isArray(updatedData)) {
      setModelPool(updatedData);
      localStorage.setItem('model_pool_cache', JSON.stringify(updatedData));
      setLoadingModels(false);
      return;
    }

    try {
      // Check cache first (only on initial load if modelPool is empty)
      if (modelPool.length === 0) {
        const cached = localStorage.getItem('model_pool_cache');
        if (cached) {
          setModelPool(JSON.parse(cached));
          setLoadingModels(false);
        }
      }

      const { data, error } = await supabase
        .from('models')
        .select('id, name, email')
        .order('name');
      
      if (error) throw error;
      
      if (data) {
        setModelPool(data);
        localStorage.setItem('model_pool_cache', JSON.stringify(data));
      }
    } catch (error) {
      console.error("Error fetching models at App level:", error);
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const sId = q.get('submissionId');
    const aId = q.get('assignmentId');
    const m = q.get('mode');
    // Skip model pool fetching on model feedback links for fastest load
    if (!sId || !aId || m === 'edit') {
      fetchModelPool();
    } else {
      setLoadingModels(false);
    }
  }, []);

  // Check for parameters in URL
  const query = new URLSearchParams(window.location.search);
  const submissionId = query.get('submissionId');
  const assignmentId = query.get('assignmentId');
  const round = query.get('round');
  const mode = query.get('mode');

  // If viewing standalone photo zoom (e.g. clicked from Google Sheets or direct link)
  if (mode === 'zoom' || mode === 'photoZoom') {
    return (
      <div className="min-h-screen bg-[#070a11]">
        <Toaster />
        <StandalonePhotoZoomView />
      </div>
    );
  }

  // If viewing a model response link (submissionId + assignmentId, but NOT in edit mode)
  if (submissionId && assignmentId && mode !== 'edit') {
    return (
      <div className="min-h-screen bg-slate-50 p-4 md:p-8">
        <Toaster />
        <div className="max-w-3xl mx-auto">
          <ModelResponseView 
            submissionId={submissionId} 
            assignmentId={assignmentId} 
            round={round || '1'} 
          />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f9f6f7] font-sans text-[#231b1e] selection:bg-[#efa4a9]/40">
      <Toaster />

      {/* Unified Header Banner & Navigation Shell — Matched to Form / Models / History Width */}
      <div
        className={`mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-5 transition-all duration-200 ${
          activeTab === 'history' ? 'max-w-7xl' : 'max-w-4xl'
        }`}
      >
        <div className="rounded-xl overflow-hidden border border-[#e8dfe2] shadow-xs bg-white">
          {/* SOIE Brand Header Banner (#efa4a9 | Left: 4-Model Photo | Center: SOIE Logo | Right: Full-Height Borderless Marquee) */}
          <header className="w-full bg-[#efa4a9] border-b border-[#df8e94] relative overflow-hidden">
            <div className="relative h-36 sm:h-44 md:h-52 px-0 flex items-center justify-between">
              {/* Left Zone: 4-Model Editorial Photo Flush Left */}
              <div className="hidden sm:block h-full w-[210px] md:w-[276px] lg:w-[300px] shrink-0 overflow-hidden relative pointer-events-none select-none">
                <img
                  src={soieHeaderBanner}
                  alt="SOIE Intimate Apparel Models"
                  className="h-[116%] w-full object-cover object-[86%_8%]"
                  loading="eager"
                  referrerPolicy="no-referrer"
                />
                {/* Soft right fade blending cleanly into #efa4a9 toward the centered logo */}
                <div className="absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-[#efa4a9] via-[#efa4a9]/75 to-transparent" />
              </div>

              {/* Center Zone: Dark Grey SOIE Logo Centered Cleanly */}
              <div className="flex-1 h-full flex items-center justify-center px-4 relative z-10 min-w-0">
                <img
                  src="/assets/aistudio/Soie_Logo_b0c116bc.png"
                  alt="SOIE"
                  className="h-10 sm:h-12 md:h-15 w-auto max-w-full object-contain object-center select-none brightness-95 contrast-110"
                  loading="eager"
                  referrerPolicy="no-referrer"
                />
              </div>

              {/* Right Zone: Full-Height Borderless Contained Marquee (Right-to-Left, Strictly Clipped to Right Zone) */}
              <div
                className="soie-marquee-box hidden sm:block h-full w-[210px] md:w-[276px] lg:w-[300px] shrink-0 overflow-hidden relative z-10"
                aria-label="SOIE Models Lookbook Marquee"
              >
                <div className="soie-marquee-track h-full items-stretch gap-1.5">
                  {[...HEADER_MARQUEE_PHOTOS, ...HEADER_MARQUEE_PHOTOS].map((photo, idx) => (
                    <div
                      key={`${photo.id}-${idx}`}
                      className={`${photo.widthClass} h-full shrink-0 overflow-hidden bg-[#e7989e]`}
                    >
                      <img
                        src={photo.src}
                        alt={photo.alt}
                        className={`w-full h-full object-cover ${photo.imgClass} select-none`}
                        loading="eager"
                        referrerPolicy="no-referrer"
                      />
                    </div>
                  ))}
                </div>
                {/* Soft left gradient melt into #efa4a9 so marquee stays cleanly separated from centered logo */}
                <div className="pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-[#efa4a9] via-[#efa4a9]/75 to-transparent" />
              </div>
            </div>
          </header>

          {/* Navigation Tabs Bar BELOW Header Banner */}
          <div className="w-full bg-white px-4 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <nav
              aria-label="Primary Navigation"
              className="flex items-center gap-1 bg-[#f6f1f3] p-1 rounded-lg border border-[#ebe0e4] overflow-x-auto"
            >
              <button
                type="button"
                onClick={handleOpenNewForm}
                className={`px-3.5 py-2 rounded-md text-xs sm:text-sm font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'form'
                    ? 'bg-[#8a3546] text-white shadow-xs'
                    : 'text-[#4c3e43] hover:text-[#231b1e] hover:bg-white/75'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Fit Request Form</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('history')}
                className={`px-3.5 py-2 rounded-md text-xs sm:text-sm font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'history'
                    ? 'bg-[#8a3546] text-white shadow-xs'
                    : 'text-[#4c3e43] hover:text-[#231b1e] hover:bg-white/75'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>Submission History</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('models')}
                className={`px-3.5 py-2 rounded-md text-xs sm:text-sm font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'models'
                    ? 'bg-[#8a3546] text-white shadow-xs'
                    : 'text-[#4c3e43] hover:text-[#231b1e] hover:bg-white/75'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Models Directory</span>
              </button>
            </nav>

            {/* Sheets Setup Action */}
            <div className="flex items-center shrink-0">
              <GoogleSheetsSetupModal />
            </div>
          </div>
        </div>
      </div>

      {/* Main Content Area — Direct conditional rendering for reliable visibility */}
      <main
        className={`mx-auto pt-5 px-4 sm:px-6 lg:px-8 pb-16 transition-all duration-200 ${
          activeTab === 'history' ? 'max-w-7xl' : 'max-w-4xl'
        }`}
      >
        {activeTab === 'form' && (
          <div>
            <div className="mb-5">
              <h1 className="text-2xl font-semibold text-[#231b1e] tracking-tight font-heading">
                Sample Fit Request
              </h1>
              <p className="text-sm text-[#6b5c61] mt-1">
                Assign garment samples to models for fitting evaluation. Responses sync automatically.
              </p>
            </div>
            {/* Use a key based on URL params and version to force re-mounting when we click from history */}
            <FormTab
              key={`${window.location.search}-${urlVersion}`}
              modelPool={modelPool}
              loadingModels={loadingModels}
              refreshModels={fetchModelPool}
              onResetNewForm={handleOpenNewForm}
            />
          </div>
        )}

        {activeTab === 'history' && <HistoryTab onEdit={handleEditSubmission} />}

        {activeTab === 'models' && (
          <ManageModelsTab
            modelPool={modelPool}
            loadingModels={loadingModels}
            onModelsChange={fetchModelPool}
          />
        )}
      </main>
    </div>
  );
}
