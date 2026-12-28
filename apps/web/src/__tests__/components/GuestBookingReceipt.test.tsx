/** @jest-environment jsdom */
import {render,screen} from '@testing-library/react';
import BookingPage from '@/app/booking/[id]/page';
const rpc=jest.fn();
const maybeSingle=jest.fn();
const getUser=jest.fn();
const mockHolds=jest.fn();
const mockRedirect=jest.fn((url:string)=>{throw new Error(`redirect ${url}`);});
jest.mock('@/lib/supabaseService',()=>({getServiceClient:()=>({})}));
jest.mock('@/lib/staffApplicationApprovalService',()=>({isBusinessOwner:async()=>false}));
jest.mock('@/lib/administrator/branchHeld',()=>({holdsBookingBranch:(...args:unknown[])=>mockHolds(...args)}));
// The receipt is asked for without any session: whoever has the link gets the same one.
jest.mock('@/lib/supabaseHelpers',()=>({
    createSupabaseServerClient:async()=>({from:()=>({select:()=>({eq:()=>({maybeSingle})})}),auth:{getUser:()=>getUser()}}),
    createSupabaseAnonClient:()=>({rpc}),
}));
jest.mock('next/headers',()=>({headers:async()=>new Headers()}));
const mockLanguage={locale:'ru',t:(_key:string,fallback?:string)=>fallback??_key};
jest.mock('@/app/_components/i18n/LanguageProvider',()=>({LanguageProvider:({children}:{children:React.ReactNode})=>children,useLanguage:()=>mockLanguage}));
jest.mock('next/navigation',()=>({redirect:(url:string)=>mockRedirect(url),useRouter:()=>({refresh:jest.fn()})}));
jest.mock('@/app/booking/[id]/NotFoundMessage',()=>({__esModule:true,default:()=> <div>Receipt not found</div>}));
const mockLayout=jest.fn();
jest.mock('@/app/booking/[id]/BookingLayoutClient',()=>({__esModule:true,default:(props:{services:{name_ru:string;duration_min:number}[];status:string})=>{mockLayout(props);return <div>{props.status}{props.services?.map(s=><span key={s.name_ru}>{s.name_ru}:{s.duration_min}</span>)}</div>;}}));
beforeEach(()=>{rpc.mockReset();maybeSingle.mockReset();maybeSingle.mockResolvedValue({data:null});getUser.mockResolvedValue({data:{user:null}});mockHolds.mockReset();});
async function renderGuestReceipt(){
    const page=await BookingPage({params:Promise.resolve({id:'booking'})});
    const fallback=page as React.ReactElement<{id:string}>;
    render(await (fallback.type as (props:{id:string})=>Promise<React.ReactNode>)(fallback.props));
}
it('renders guest receipt composition from narrow public receipt RPC, not an admin client',async()=>{
    rpc.mockResolvedValue({data:[{id:'booking',status:'confirmed',start_at:'2026-10-12T03:00:00Z',staff_name:'Test',services:[{name_ru:'First',duration_min:60},{name_ru:'Second',duration_min:1}]}],error:null});
    await renderGuestReceipt();
    expect(rpc).toHaveBeenCalledWith('booking_receipt_public',{p_id:'booking'});
    expect(screen.getByText('First:60')).toBeTruthy();expect(screen.getByText('Second:1')).toBeTruthy();
});
// docs/BUGS.md B-040: the receipt said neither where to come nor whom to call.
it('names the salon, the branch and the phone to a guest; a database without the column still shows the visit',async()=>{
    const visit={id:'booking',status:'confirmed',start_at:'2026-10-12T03:00:00Z',staff_name:'Test',services:[{name_ru:'First',duration_min:60,price_from:500,price_to:800}]};
    const salon={name:'Салон Ак',slug:'salon-ak',phones:null,contact_phone:'+996555000001',contact_whatsapp:null,
        branch:{name:'Центр',address:'ул. Ленина, 1',lat:42.87,lon:74.6,contact_phone:null,contact_whatsapp:'+996700000002',inherit_business_contacts:true}};
    rpc.mockResolvedValue({data:[{...visit,salon}],error:null});await renderGuestReceipt();
    expect(mockLayout).toHaveBeenLastCalledWith(expect.objectContaining({viewer:'guest',salonName:'Салон Ак',salonSlug:'salon-ak',phone:'+996555000001',whatsapp:'+996700000002',
        branch:{name:'Центр',address:'ул. Ленина, 1',lat:42.87,lon:74.6},services:visit.services}));
    rpc.mockResolvedValue({data:[visit],error:null});await renderGuestReceipt();
    expect(mockLayout).toHaveBeenLastCalledWith(expect.objectContaining({salonName:null,salonSlug:null,phone:null,whatsapp:null,branch:null}));
});
it('keeps a missing receipt on the safe not-found surface',async()=>{
    rpc.mockResolvedValue({data:[],error:null});await renderGuestReceipt();
    expect(screen.getByText('Receipt not found')).toBeTruthy();
    expect(rpc).toHaveBeenCalledTimes(1);
});
it('sends an administrator of the branch to their own card, and only them',async()=>{
    getUser.mockResolvedValue({data:{user:{id:'someone'}}});rpc.mockResolvedValue({data:[],error:null});
    mockHolds.mockResolvedValue(true);
    await expect(BookingPage({params:Promise.resolve({id:'booking'})})).rejects.toThrow('redirect /administrator/booking/booking');
    expect(mockHolds).toHaveBeenCalledWith({},'someone','booking');
    mockHolds.mockResolvedValue(false);await renderGuestReceipt();
    expect(screen.getByText('Receipt not found')).toBeTruthy();
});
// FE-08: an unavailable receipt is an error with a retry, not "not found" right after booking.
it('shows an unavailable receipt as a load error with a retry',async()=>{
    rpc.mockResolvedValue({data:null,error:{message:'Unavailable'}});
    const page=await BookingPage({params:Promise.resolve({id:'booking'})});
    const fallback=page as React.ReactElement<{id:string}>;
    const content=await (fallback.type as (props:{id:string})=>Promise<React.ReactElement>)(fallback.props);
    render(content);
    expect(screen.queryByText('Receipt not found')).toBeNull();
    expect(screen.getByRole('button',{name:'Повторить'})).toBeTruthy();
});
