import React, { useState, useEffect } from 'react';
import { supabase, adminAuthClient } from '../supabaseClient';
import { ViewState } from '../App';
import { 
  Building2, Users, CreditCard, Palette, BarChart, 
  Settings, LogOut, ArrowLeft, Plus, Check, Trash2, X, Activity, Eye, MousePointerClick
} from 'lucide-react';
import { openPaystackPayment } from '../utils/paystackClient';
import BrandLogo from '../components/BrandLogo';
import { useCurrency } from '../context/CurrencyContext';
import { formatCurrencyAmount } from '../utils/currency';
import { toast } from '../components/Toast';
import { extractAuthErrorMessage } from '../utils/authError';
import { SeoHead } from '../components/seo/SeoHead';
import { trackFacebookPurchase } from '../utils/conversionAnalytics';

export default function EnterpriseDashboard({ onNavigate, isDarkMode, toggleDarkMode }: { onNavigate: (view: ViewState) => void, isDarkMode: boolean, toggleDarkMode: () => void }) {
  const { currency, formatNgn, getCheckout } = useCurrency();
  const enterpriseCheckout = getCheckout(99000);
  const seatsCheckout = getCheckout(25000);
  const [loading, setLoading] = useState(true);
  const [enterprise, setEnterprise] = useState<any>(null);
  const [employees, setEmployees] = useState<any[]>([]);
  const [networkViews, setNetworkViews] = useState(0);
  const [activeTab, setActiveTab] = useState<'overview' | 'employees' | 'branding' | 'billing'>('overview');
  
  // Create / Edit Employee State
  const [isCreatingEmployee, setIsCreatingEmployee] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<any>(null);
  const [employeeForm, setEmployeeForm] = useState({
    email: '', password: '', full_name: '', headline: '', bio: '', username: ''
  });

  // Branding State
  const [brandForm, setBrandForm] = useState({
    name: '', brand_color: '#000000', logo_url: '', brand_font: 'sans'
  });
  const [profile, setProfile] = useState<any>(null);
  const [showCompanyNameModal, setShowCompanyNameModal] = useState(false);
  const [companyNameInput, setCompanyNameInput] = useState('');
  const [creatingEnterpriseLoading, setCreatingEnterpriseLoading] = useState(false);
  const [pendingRemoveId, setPendingRemoveId] = useState<string | null>(null);

  useEffect(() => {
    fetchEnterpriseData();
  }, []);

  const fetchEnterpriseData = async () => {
    setLoading(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      onNavigate('login');
      return;
    }

    const { data: userProfile } = await supabase.from('profiles').select('*').eq('id', user.id).single();
    if (userProfile) setProfile(userProfile);
    
    if (userProfile && userProfile.enterprise_id) {
      const { data: ent } = await supabase.from('enterprises').select('*').eq('id', userProfile.enterprise_id).single();
      if (ent) {
        if (ent.owner_id !== user.id) {
          toast.error("You belong to an enterprise, but you are not the owner. Access denied to Enterprise Dashboard.");
          onNavigate('user-dashboard');
          return;
        }
        setEnterprise(ent);
        setBrandForm({
          name: ent.name || '',
          brand_color: ent.brand_color || '#000000',
          logo_url: ent.logo_url || '',
          brand_font: ent.brand_font || 'sans'
        });
        
        // Fetch employees
        const { data: emps } = await supabase.from('profiles').select('*').eq('enterprise_id', ent.id);
        if (emps) {
          setEmployees(emps);
          // Fetch analytics for employees
          const empIds = emps.map(e => e.id);
          if (empIds.length > 0) {
            try {
              const res = await fetch('/api/analytics/batch-views', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ profile_ids: empIds })
              });
              if (res.ok) {
                const json = await res.json();
                setNetworkViews(json.totalViews || 0);
              }
            } catch (e) {
              console.warn("Enterprise views fetch error:", e);
            }
          }
        }
      }
    }
    setLoading(false);
  };

  const handleCreateEnterpriseSuccess = async () => {
    setShowCompanyNameModal(true);
  };

  const handleConfirmCompanyCreation = async (e: React.FormEvent) => {
    e.preventDefault();
    const newEntName = companyNameInput.trim();
    if (!newEntName) {
      toast.error('Please enter your company name.');
      return;
    }

    setCreatingEnterpriseLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: newEnt, error: entError } = await supabase.from('enterprises').insert({
        name: newEntName,
        owner_id: user.id,
        total_seats: 20
      }).select().single();

      if (entError) throw entError;

      await supabase.from('profiles').update({
        enterprise_id: newEnt.id,
        is_enterprise_owner: true
      }).eq('id', user.id);

      setShowCompanyNameModal(false);
      setCompanyNameInput('');
      toast.success(`Enterprise organization "${newEntName}" created!`);
      fetchEnterpriseData();
    } catch (err: any) {
      toast.error("Error: " + err.message);
    } finally {
      setCreatingEnterpriseLoading(false);
    }
  };

  const handleSaveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enterprise) return;

    try {
      const { error } = await supabase.from('enterprises').update({
        name: brandForm.name,
        brand_color: brandForm.brand_color,
        logo_url: brandForm.logo_url,
        brand_font: brandForm.brand_font
      }).eq('id', enterprise.id);

      if (error) throw error;
      toast.success("Brand settings updated! Employee profiles now inherit these guidelines.");
      fetchEnterpriseData();
    } catch (err: any) {
      toast.error("Error saving branding: " + err.message);
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (employees.length >= (enterprise?.total_seats || 20)) {
      toast.error("You have reached your seat limit. Update billing to add more seats.");
      return;
    }

    try {
      // Create via adminAuthClient to avoid logging out the enterprise owner
      const { data, error } = await adminAuthClient.auth.signUp({
        email: employeeForm.email,
        password: employeeForm.password,
        options: {
          data: {
            full_name: employeeForm.full_name
          }
        }
      });
      if (error) {
        toast.error(extractAuthErrorMessage(error, 'signup'));
      } else if (data.user) {
        // Wait for profile trigger to complete
        await new Promise(r => setTimeout(r, 1000));
        
        // Update user profile to link to enterprise using the enterprise owner's session
        await supabase.from('profiles').upsert({
          id: data.user.id,
          enterprise_id: enterprise.id,
          username: employeeForm.username || undefined,
          headline: employeeForm.headline || undefined,
          bio: employeeForm.bio || undefined
        });
        await adminAuthClient.auth.signOut().catch(() => {});
        
        toast.success(`Employee ${employeeForm.full_name} created successfully!`);
        setIsCreatingEmployee(false);
        setEmployeeForm({ email: '', password: '', full_name: '', headline: '', bio: '', username: '' });
        fetchEnterpriseData();
      }
    } catch (err: any) {
      toast.error(extractAuthErrorMessage(err, 'signup'));
    }
  };

  const handleUpdateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmployee) return;

    try {
      const { error } = await supabase.from('profiles').update({
        full_name: employeeForm.full_name,
        username: employeeForm.username,
        headline: employeeForm.headline,
        bio: employeeForm.bio
      }).eq('id', editingEmployee.id);
      
      if (error) throw error;
      
      toast.success("Employee updated successfully!");
      setEditingEmployee(null);
      setEmployeeForm({ email: '', password: '', full_name: '', headline: '', bio: '', username: '' });
      fetchEnterpriseData();
    } catch (err: any) {
      toast.error("Error updating employee: " + err.message);
    }
  };

  const handleDeleteEmployee = async (id: string) => {
    try {
       const { error } = await supabase.from('profiles').update({
         enterprise_id: null
       }).eq('id', id);
       if (error) throw error;
       setPendingRemoveId(null);
       toast.success('Employee unlinked from enterprise.');
       fetchEnterpriseData();
    } catch (err: any) {
      toast.error("Error: " + err.message);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#0A0B0E] flex items-center justify-center font-bold text-xs uppercase tracking-wider text-neutral-400">
        Loading Enterprise Fleet...
      </div>
    );
  }

  if (!enterprise) {
    // Upsell state
    return (
      <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#0A0B0E] text-neutral-900 dark:text-white selection:bg-[#16a34a] selection:text-neutral-950 font-sans flex items-center justify-center p-4">
        <SeoHead
          title="Enterprise Organization Fleet | CHIP NG"
          description="Manage corporate NFC card seats, brand guidelines, and team analytics."
          canonicalPath="/enterprise"
          noindex={true}
        />
        <div className="bg-white dark:bg-[#111318] max-w-xl w-full p-8 sm:p-10 rounded-3xl shadow-sm border border-neutral-200/80 dark:border-white/10 text-center">
          <div className="flex justify-center mb-6">
            <BrandLogo size="lg" iconOnly />
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight mb-3">Enterprise Organization Fleet</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-8 leading-relaxed">
            Centralize your corporate networking. Issue NFC cards, manage employee bio links under one billing account, enforce corporate brand guidelines, and track aggregate tap analytics.
          </p>
          
          <div className="bg-neutral-50/70 dark:bg-white/[0.02] border border-neutral-200/60 dark:border-white/5 rounded-2xl p-5 text-left mb-8 space-y-3">
            <div className="flex items-center gap-2.5"><Check className="w-5 h-5 text-[#16a34a] dark:text-[#16a34a]" /> <span className="text-sm font-medium">20+ NFC Cards & Bio Seats included</span></div>
            <div className="flex items-center gap-2.5"><Check className="w-5 h-5 text-[#16a34a] dark:text-[#16a34a]" /> <span className="text-sm font-medium">Centralized Brand & Logo Control</span></div>
            <div className="flex items-center gap-2.5"><Check className="w-5 h-5 text-[#16a34a] dark:text-[#16a34a]" /> <span className="text-sm font-medium">Team-wide Tap Telemetry & Conversion Tracking</span></div>
            <div className="flex items-center gap-2.5"><Check className="w-5 h-5 text-[#16a34a] dark:text-[#16a34a]" /> <span className="text-sm font-medium">Single Consolidated Monthly Invoice in {currency}</span></div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <button 
              onClick={() => onNavigate('user-dashboard')} 
              className="flex-1 py-3.5 border border-neutral-200/80 dark:border-white/10 text-neutral-900 dark:text-white rounded-full text-xs font-bold hover:bg-neutral-100 dark:hover:bg-white/5 transition-all"
            >
              Back to Personal
            </button>
            <button
              type="button"
              onClick={async () => {
                const txRef = `ENT_${Math.random().toString(36).substring(2, 10).toUpperCase()}`;
                try {
                  await openPaystackPayment({
                    txRef,
                    amount: enterpriseCheckout.checkoutAmount,
                    currency: enterpriseCheckout.checkoutCurrency,
                    customer: {
                      email: profile?.contact_email || profile?.email || 'admin@example.com',
                      name: profile?.name || 'Enterprise Admin',
                    },
                    title: 'CHIP NG — Enterprise Fleet Plan',
                    description: `Enterprise Organization Fleet Subscription (${formatCurrencyAmount(enterpriseCheckout.checkoutAmount, enterpriseCheckout.checkoutCurrency)}/mo)`,
                    onSuccess: () => {
                      trackFacebookPurchase({
                        transactionId: txRef,
                        value: enterpriseCheckout.checkoutAmount,
                        currency: enterpriseCheckout.checkoutCurrency,
                        contentId: 'enterprise_fleet',
                        contentName: 'CHIP NG Enterprise Fleet Plan',
                        numItems: 1,
                      });
                      handleCreateEnterpriseSuccess();
                    },
                  });
                } catch (err: any) {
                  toast.error(err?.message || 'Failed to open Paystack gateway');
                }
              }}
              className="flex-1 py-3.5 bg-[#16a34a] hover:bg-[#15803d] text-white rounded-full text-xs font-bold transition-all shadow-sm cursor-pointer"
            >
              Subscribe ({formatNgn(99000)}/mo)
            </button>
          </div>
        </div>

        {showCompanyNameModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
            <form onSubmit={handleConfirmCompanyCreation} className="bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 rounded-3xl max-w-sm w-full p-6 shadow-2xl space-y-4">
              <h3 className="text-base font-bold text-neutral-950 dark:text-white">Payment Successful</h3>
              <p className="text-xs text-neutral-600 dark:text-neutral-400">Enter your company or organization name to finalize your Enterprise fleet setup.</p>
              <input
                type="text"
                required
                autoFocus
                placeholder="e.g. Acme Nigeria Ltd"
                value={companyNameInput}
                onChange={(e) => setCompanyNameInput(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl border border-neutral-200/80 dark:border-white/10 bg-neutral-50 dark:bg-[#151821] text-sm text-neutral-950 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]/50"
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCompanyNameModal(false)}
                  className="px-4 py-2 rounded-full border border-neutral-200/80 dark:border-white/10 text-xs font-semibold text-neutral-700 dark:text-neutral-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingEnterpriseLoading}
                  className="px-5 py-2 rounded-full bg-[#16a34a] hover:bg-[#15803d] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {creatingEnterpriseLoading ? 'Creating...' : 'Create Organization'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  // Dashboard state
  return (
    <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#0A0B0E] text-neutral-900 dark:text-white font-sans selection:bg-[#16a34a] selection:text-neutral-950 transition-colors pb-20">
      <SeoHead
        title={`${enterprise.name || 'Enterprise Fleet'} | CHIP NG`}
        description="Manage corporate NFC card seats, brand guidelines, and team analytics."
        canonicalPath="/enterprise"
        noindex={true}
      />
      {/* Header */}
      <header className="sticky top-0 z-40 bg-[#FAFAFA]/85 dark:bg-[#0A0B0E]/85 backdrop-blur-md border-b border-neutral-200/80 dark:border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <BrandLogo size="xs" iconOnly />
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm text-neutral-950 dark:text-white tracking-tight">{enterprise.name}</span>
                <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-[#16a34a] text-white">Enterprise Fleet</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-4">
            <button 
              onClick={() => onNavigate('user-dashboard')} 
              className="px-4 py-2 rounded-full border border-neutral-200/80 dark:border-white/10 text-xs font-bold hover:bg-neutral-100 dark:hover:bg-white/5 transition-colors flex items-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4"/> Back to Personal Console
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 flex flex-col md:flex-row gap-8">
        
        {/* Sidebar Nav */}
        <aside className="w-full md:w-64 shrink-0">
          <nav className="flex flex-row md:flex-col gap-2 overflow-x-auto md:overflow-visible scrollbar-hide pb-2 md:pb-0">
            {[
              { id: 'overview', label: 'Overview', icon: BarChart },
              { id: 'employees', label: 'Team Directory', icon: Users },
              { id: 'branding', label: 'Brand Center', icon: Palette },
              { id: 'billing', label: 'Billing & Seats', icon: CreditCard },
            ].map(item => (
              <button 
                key={item.id}
                onClick={() => setActiveTab(item.id as any)}
                className={`flex items-center gap-3 px-4 py-3 text-left w-auto md:w-full shrink-0 md:shrink text-xs font-bold rounded-2xl transition-all ${activeTab === item.id ? 'bg-[#16a34a] text-white shadow-sm' : 'hover:bg-neutral-100 dark:hover:bg-white/5 text-neutral-600 dark:text-neutral-400'}`}
              >
                <item.icon className="w-4 h-4" /> {item.label}
              </button>
            ))}
          </nav>
        </aside>

        {/* Main Content */}
        <main className="flex-1 min-w-0">
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div>
                <h2 className="text-2xl font-bold tracking-tight text-neutral-950 dark:text-white">Enterprise Overview</h2>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Real-time team engagement and NFC tap telemetry</p>
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <div className="bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 p-6 rounded-3xl shadow-sm">
                  <div className="text-xs font-semibold uppercase tracking-wider text-neutral-400 mb-2">Allocated Seats</div>
                  <div className="text-4xl font-extrabold text-neutral-950 dark:text-white">{employees.length}<span className="text-lg font-bold text-neutral-400">/{enterprise.total_seats}</span></div>
                </div>
                <div className="bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 p-6 rounded-3xl shadow-sm">
                  <div className="text-xs font-semibold uppercase tracking-wider text-neutral-400 mb-2">Network Profile Views</div>
                  <div className="text-4xl font-extrabold text-neutral-950 dark:text-white flex items-center gap-2">
                    {networkViews} <Activity className="w-6 h-6 text-[#16a34a] dark:text-[#16a34a]" />
                  </div>
                </div>
                <div className="bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 p-6 rounded-3xl shadow-sm">
                  <div className="text-xs font-semibold uppercase tracking-wider text-neutral-400 mb-2">Average Tap CTR</div>
                  <div className="text-4xl font-extrabold text-neutral-950 dark:text-white">12.4%</div>
                </div>
              </div>

              <div className="bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 rounded-3xl p-6 sm:p-8 shadow-sm">
                <h3 className="font-bold text-base text-neutral-950 dark:text-white mb-6">Weekly Engagement Growth</h3>
                <div className="h-48 flex items-end gap-3 text-neutral-400 text-xs">
                  {[4, 12, 8, 15, 20, 18, 25].map((val, i) => (
                    <div key={i} className="flex-1 flex flex-col items-center gap-2">
                       <div className="w-full bg-[#16a34a]/20 hover:bg-[#16a34a] rounded-t-xl transition-all" style={{ height: `${(val/25)*100}%` }}></div>
                       <span className="font-medium text-[11px]">Day {i+1}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'employees' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row justify-between sm:items-end gap-4">
                 <div>
                   <h2 className="text-2xl font-bold tracking-tight text-neutral-950 dark:text-white">Team Directory</h2>
                   <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Centrally provision and manage employee bio cards & cards.</p>
                 </div>
                 <button 
                   onClick={() => setIsCreatingEmployee(true)}
                   className="bg-[#16a34a] hover:bg-[#15803d] text-white px-5 py-2.5 rounded-full text-xs font-bold flex items-center gap-2 shadow-sm transition-all self-start sm:self-auto cursor-pointer"
                 >
                   <Plus className="w-4 h-4" /> Add Team Member
                 </button>
              </div>

              {(isCreatingEmployee || editingEmployee) && (
                <div className="bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 rounded-3xl p-6 sm:p-8 mb-6 shadow-sm">
                  <div className="flex justify-between items-center mb-6">
                    <h3 className="font-bold text-base text-neutral-950 dark:text-white">{editingEmployee ? `Edit Employee: ${editingEmployee.full_name}` : 'Provision New Employee Account'}</h3>
                    <button onClick={() => { setIsCreatingEmployee(false); setEditingEmployee(null); setEmployeeForm({ email: '', password: '', full_name: '', headline: '', bio: '', username: '' }); }} className="text-neutral-400 hover:text-neutral-900 dark:hover:text-white"><X className="w-5 h-5"/></button>
                  </div>
                  
                  <form onSubmit={editingEmployee ? handleUpdateEmployee : handleCreateEmployee} className="space-y-4">
                    {!editingEmployee && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-1.5">Email</label>
                          <input required type="email" value={employeeForm.email} onChange={e => setEmployeeForm({...employeeForm, email: e.target.value})} className="w-full px-4 py-2.5 border border-neutral-200/80 dark:border-white/10 rounded-xl bg-neutral-50 dark:bg-[#151821] text-neutral-900 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]/50 text-sm" />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-1.5">Temporary Password</label>
                          <input required type="password" value={employeeForm.password} onChange={e => setEmployeeForm({...employeeForm, password: e.target.value})} className="w-full px-4 py-2.5 border border-neutral-200/80 dark:border-white/10 rounded-xl bg-neutral-50 dark:bg-[#151821] text-neutral-900 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]/50 text-sm" />
                        </div>
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-1.5">Full Name</label>
                        <input required type="text" value={employeeForm.full_name} onChange={e => setEmployeeForm({...employeeForm, full_name: e.target.value})} className="w-full px-4 py-2.5 border border-neutral-200/80 dark:border-white/10 rounded-xl bg-neutral-50 dark:bg-[#151821] text-neutral-900 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]/50 text-sm" />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-1.5">Username (Bio URL slug)</label>
                        <input type="text" value={employeeForm.username} onChange={e => setEmployeeForm({...employeeForm, username: e.target.value})} className="w-full px-4 py-2.5 border border-neutral-200/80 dark:border-white/10 rounded-xl bg-neutral-50 dark:bg-[#151821] text-neutral-900 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]/50 text-sm" />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-1.5">Headline / Department</label>
                      <input type="text" value={employeeForm.headline} onChange={e => setEmployeeForm({...employeeForm, headline: e.target.value})} className="w-full px-4 py-2.5 border border-neutral-200/80 dark:border-white/10 rounded-xl bg-neutral-50 dark:bg-[#151821] text-neutral-900 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]/50 text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-1.5">Bio</label>
                      <textarea rows={3} value={employeeForm.bio} onChange={e => setEmployeeForm({...employeeForm, bio: e.target.value})} className="w-full px-4 py-2.5 border border-neutral-200/80 dark:border-white/10 rounded-xl bg-neutral-50 dark:bg-[#151821] text-neutral-900 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]/50 text-sm resize-none" />
                    </div>
                    <button type="submit" className="bg-[#16a34a] hover:bg-[#15803d] text-white px-6 py-3 rounded-full text-xs font-bold uppercase tracking-wider w-full shadow-sm transition-all cursor-pointer">
                      {editingEmployee ? 'Save Changes' : 'Create Employee Profile'}
                    </button>
                  </form>
                </div>
              )}

              <div className="bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 rounded-3xl overflow-hidden shadow-sm">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-neutral-200/80 dark:border-white/10 bg-neutral-50/50 dark:bg-white/[0.02]">
                      <th className="p-4 text-xs font-semibold uppercase tracking-wider text-neutral-400">Name</th>
                      <th className="p-4 text-xs font-semibold uppercase tracking-wider text-neutral-400">Role</th>
                      <th className="p-4 text-xs font-semibold uppercase tracking-wider text-neutral-400">Public Link</th>
                      <th className="p-4 text-xs font-semibold uppercase tracking-wider text-neutral-400 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {employees.map(emp => (
                      <tr key={emp.id} className="border-b border-neutral-100 dark:border-white/5 last:border-0 hover:bg-neutral-50/50 dark:hover:bg-white/[0.02] transition-colors">
                        <td className="p-4 font-bold text-neutral-950 dark:text-white">{emp.full_name}</td>
                        <td className="p-4 text-neutral-500 dark:text-neutral-400">{emp.headline || '-'}</td>
                        <td className="p-4">
                          {emp.username ? (
                            <a href={`/${emp.username}`} target="_blank" rel="noreferrer" className="text-[#0066cc] dark:text-[#58a6ff] hover:underline font-medium">/{emp.username}</a>
                          ) : '-'}
                        </td>
                        <td className="p-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <button 
                              onClick={() => {
                                setEditingEmployee(emp);
                                setEmployeeForm({
                                  email: '', password: '', full_name: emp.full_name || '', headline: emp.headline || '', bio: emp.bio || '', username: emp.username || ''
                                });
                              }}
                              className="px-3 py-1.5 text-xs font-bold rounded-lg border border-neutral-200/80 dark:border-white/10 hover:bg-neutral-100 dark:hover:bg-white/5 transition-colors"
                            >
                              Edit
                            </button>
                            {pendingRemoveId === emp.id ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  onClick={() => handleDeleteEmployee(emp.id)}
                                  className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500 cursor-pointer"
                                >
                                  Remove
                                </button>
                                <button
                                  onClick={() => setPendingRemoveId(null)}
                                  className="px-2 py-1 rounded-lg border border-neutral-200/80 dark:border-white/10 text-xs font-semibold text-neutral-600 dark:text-neutral-300 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button onClick={() => setPendingRemoveId(emp.id)} className="p-1.5 text-neutral-400 hover:text-red-500 transition-colors cursor-pointer" title="Remove employee">
                                <Trash2 className="w-4 h-4"/>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {employees.length === 0 && (
                      <tr>
                        <td colSpan={4} className="p-10 text-center text-neutral-400 text-sm">No employees added yet.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'branding' && (
            <div className="space-y-6 max-w-2xl">
              <div>
                 <h2 className="text-2xl font-bold tracking-tight text-neutral-950 dark:text-white">Corporate Brand Center</h2>
                 <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Settings here will reflect globally across all employee profiles.</p>
              </div>

              <form onSubmit={handleSaveBranding} className="bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 rounded-3xl p-6 sm:p-8 space-y-6 shadow-sm">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-1.5">Company Name</label>
                  <input required type="text" value={brandForm.name} onChange={e => setBrandForm({...brandForm, name: e.target.value})} className="w-full px-4 py-2.5 border border-neutral-200/80 dark:border-white/10 rounded-xl bg-neutral-50 dark:bg-[#151821] text-neutral-900 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]/50 text-sm" />
                </div>
                
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-1.5">Company Logo URL</label>
                  <input type="text" placeholder="https://..." value={brandForm.logo_url} onChange={e => setBrandForm({...brandForm, logo_url: e.target.value})} className="w-full px-4 py-2.5 border border-neutral-200/80 dark:border-white/10 rounded-xl bg-neutral-50 dark:bg-[#151821] text-neutral-900 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]/50 text-sm" />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-2">Corporate Color</label>
                    <div className="flex gap-3 items-center">
                       <input type="color" value={brandForm.brand_color} onChange={e => setBrandForm({...brandForm, brand_color: e.target.value})} className="w-10 h-10 border-0 p-0 rounded-xl cursor-pointer" />
                       <span className="text-xs font-bold uppercase tracking-wider">{brandForm.brand_color}</span>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-2">Typography</label>
                    <select 
                      value={brandForm.brand_font} 
                      onChange={e => setBrandForm({...brandForm, brand_font: e.target.value})}
                      className="w-full px-4 py-2.5 border border-neutral-200/80 dark:border-white/10 rounded-xl bg-neutral-50 dark:bg-[#151821] text-neutral-900 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]/50 text-sm"
                    >
                      <option value="sans">Inter (Modern Clean)</option>
                      <option value="mono">JetBrains Mono</option>
                      <option value="serif">Editorial Serif</option>
                    </select>
                  </div>
                </div>

                <button type="submit" className="bg-[#16a34a] hover:bg-[#15803d] text-white px-6 py-3 rounded-full text-xs font-bold uppercase tracking-wider w-full shadow-sm transition-all cursor-pointer">
                  Enforce Brand Guidelines
                </button>
              </form>
            </div>
          )}

          {activeTab === 'billing' && (
            <div className="space-y-6 max-w-xl">
              <div>
                 <h2 className="text-2xl font-bold tracking-tight text-neutral-950 dark:text-white">Billing & Seats</h2>
                 <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Manage corporate enterprise license and team seats.</p>
              </div>

              <div className="bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 rounded-3xl p-6 sm:p-8 space-y-6 shadow-sm">
                 <div className="flex items-center justify-between border-b border-neutral-100 dark:border-white/5 pb-6">
                   <div>
                     <div className="font-bold text-lg mb-0.5">Enterprise Fleet Tier</div>
                     <div className="text-xs text-neutral-500 dark:text-neutral-400 uppercase">Billed Monthly ({formatNgn(99000)})</div>
                   </div>
                   <span className="px-3 py-1 bg-[#16a34a] text-white text-xs font-bold rounded-full">Active</span>
                 </div>

                 <div>
                   <div className="flex justify-between items-center mb-2">
                     <span className="font-semibold text-xs">Seat Allocation</span>
                     <span className="text-xs font-bold text-neutral-500">{employees.length} / {enterprise.total_seats} Assigned</span>
                   </div>
                   <div className="h-2 w-full bg-neutral-100 dark:bg-white/10 rounded-full overflow-hidden">
                     <div className="h-full bg-[#16a34a]" style={{ width: `${(employees.length / enterprise.total_seats) * 100}%`}}></div>
                   </div>
                 </div>

                 <div className="pt-2">
                   <button
                     type="button"
                     onClick={async () => {
                       const txRef = `SEAT_${Math.random().toString(36).substring(2, 10).toUpperCase()}`;
                       try {
                         await openPaystackPayment({
                           txRef,
                           amount: seatsCheckout.checkoutAmount,
                           currency: seatsCheckout.checkoutCurrency,
                           customer: {
                             email: profile?.contact_email || profile?.email || 'user@example.com',
                             name: profile?.name || 'Enterprise Admin',
                           },
                           title: 'CHIP NG — 10 Additional Seats',
                           description: 'Add 10 employee seats to enterprise organization',
                           onSuccess: async () => {
                              trackFacebookPurchase({
                                transactionId: txRef,
                                value: seatsCheckout.checkoutAmount,
                                currency: seatsCheckout.checkoutCurrency,
                                contentId: 'enterprise_seats_10',
                                contentName: 'CHIP NG — 10 Additional Enterprise Seats',
                                numItems: 10,
                              });
                              const { error } = await supabase.from('enterprises').update({
                                 total_seats: enterprise.total_seats + 10
                              }).eq('id', enterprise.id);
                              if (!error) {
                                 toast.success('Seats added successfully!');
                                 fetchEnterpriseData();
                              } else {
                                 toast.error('Failed to add seats. Contact support.');
                              }
                           },
                         });
                       } catch (err: any) {
                         toast.error(err?.message || 'Failed to open Paystack gateway');
                       }
                     }}
                     className="w-full py-3 bg-[#16a34a] hover:bg-[#15803d] text-white rounded-full text-xs font-bold uppercase tracking-wider transition-all shadow-sm cursor-pointer"
                   >
                     Purchase Additional Seats ({formatCurrencyAmount(seatsCheckout.checkoutAmount, seatsCheckout.checkoutCurrency)} / 10 seats)
                   </button>
                 </div>
              </div>
            </div>
          )}

        </main>
      </div>
    </div>
  );
}
