/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';

import NewFromUser from '@/app/dashboard/staff/NewFromUser';
import { staffRu } from '@/app/_components/i18n/dictionaries/staff.ru';
import { staffEn } from '@/app/_components/i18n/dictionaries/staff.en';
import { staffKy } from '@/app/_components/i18n/dictionaries/staff.ky';

let mockLocale: 'ru'|'en'|'ky' = 'ru';
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage:() => ({locale:mockLocale,t:(key:string,fallback:string) => {
        const dictionary: Record<string,string> = {ru:staffRu,en:staffEn,ky:staffKy}[mockLocale];
        return dictionary[key] ?? fallback;
    }}),
}));

const dictionaries = {ru:staffRu,en:staffEn,ky:staffKy};
const fetchMock = jest.fn();
const created = jest.fn();
const branch = {id:'branch',name:'LIVE TEST Branch',services:[{id:'cut',name_ru:'LIVE TEST Cut',name_ky:null,name_en:null,active:true}],week:null};
const form = <NewFromUser branches={[branch]} onCreated={created} />;
beforeEach(() => {jest.clearAllMocks();global.fetch=fetchMock;});
afterEach(cleanup);

test.each(['ru','en','ky'] as const)('one line says what happens, and nothing else is asked before a search, in %s', (locale) => {
    mockLocale=locale;
    const {container}=render(form);
    const dictionary: Record<string,string> = dictionaries[locale];
    expect(screen.getByText(dictionary['staff.new.byAccount.hint'])).toBeTruthy();
    // The words above the field are its name.
    expect(screen.getByLabelText(dictionary['staff.new.search.label'],{exact:false})).toBe(screen.getByRole('textbox'));
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button',{name:dictionary['staff.new.link.submit']})).toBeNull();
    const hint=container.querySelector('label span');
    expect(hint?.textContent?.trim()).toBe(dictionary['staff.new.search.hint']);
    expect(hint?.textContent).not.toContain('((');
    expect(fetchMock).not.toHaveBeenCalled();
});

test.each(['ru','en','ky'] as const)('blank lookup stays local with a readable %s message', (locale) => {
    mockLocale=locale;
    render(form);
    fireEvent.click(screen.getByRole('button',{name:dictionaries[locale]['staff.new.search.button']}));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain(dictionaries[locale]['staff.new.table.empty.enterQuery']);
});

test('whitespace lookup removes prior rows and cannot silently reuse a previously selected account', async () => {
    mockLocale='ru';
    fetchMock.mockResolvedValue({json:async()=>({ok:true,items:[{id:'known',full_name:'LIVE TEST Known',email:'known@example.test',phone:null}]})});
    render(form);
    fireEvent.change(screen.getByRole('textbox'),{target:{value:'known@example.test'}});
    fireEvent.click(screen.getByRole('button',{name:'Найти'}));
    await screen.findByText('LIVE TEST Known');
    fireEvent.click(screen.getByRole('radio'));
    fireEvent.change(screen.getByRole('textbox'),{target:{value:'  '}});
    await waitFor(()=>expect(screen.getByRole('button',{name:'Найти'}).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button',{name:'Найти'}));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('LIVE TEST Known')).toBeNull();
    // Nobody is found, so there is nobody to invite.
    expect(screen.queryByRole('button',{name:'Отправить приглашение'})).toBeNull();
});

test('another search never keeps the person of the former one: the invitation goes to who is shown', async () => {
    mockLocale='ru';
    const answer=(items:unknown[])=>({json:async()=>({ok:true,items})});
    const person=(id:string)=>({id,full_name:`LIVE TEST ${id}`,email:`${id}@example.test`,phone:null});
    fetchMock.mockResolvedValueOnce(answer([person('first')])).mockResolvedValueOnce(answer([])).mockResolvedValueOnce(answer([person('second')]))
        .mockResolvedValueOnce({json:async()=>({ok:true,data:{id:'card',status:'pending',services_linked:1}})});
    render(form);
    const find=(q:string)=>{fireEvent.change(screen.getByRole('textbox'),{target:{value:q}});fireEvent.click(screen.getByRole('button',{name:'Найти'}));};
    find('first@example.test');
    // The only one found is already chosen.
    expect((await screen.findByRole('radio') as HTMLInputElement).checked).toBe(true);
    find('nobody@example.test');
    expect(await screen.findByText(staffRu['staff.new.table.empty.noResults'])).toBeTruthy();
    expect(screen.queryByRole('button',{name:'Отправить приглашение'})).toBeNull();
    find('second@example.test');
    await screen.findByText('LIVE TEST second');
    fireEvent.click(screen.getByRole('button',{name:'Отправить приглашение'}));
    await waitFor(()=>expect(created).toHaveBeenCalledWith(expect.objectContaining({id:'card',title:'Приглашение отправлено: LIVE TEST second'})));
    expect(JSON.parse(fetchMock.mock.calls[3][1].body)).toEqual({user_id:'second',branch_id:'branch',is_active:true,service_ids:['cut']});
});

test('local empty-query validation follows a locale switch without repeating the search', () => {
    mockLocale='ru';
    const view=render(form);
    fireEvent.click(screen.getByRole('button',{name:'Найти'}));
    mockLocale='en';
    view.rerender(<NewFromUser branches={[branch]} onCreated={created} />);
    expect(screen.getByRole('alert').textContent).toContain(staffEn['staff.new.table.empty.enterQuery']);
    expect(fetchMock).not.toHaveBeenCalled();
});

// API-06: the account is invited, not linked; the manager is told the card waits for consent.
test.each(['ru','en','ky'] as const)('creating from an account shows the pending invitation in %s', async (locale) => {
    mockLocale=locale;
    fetchMock
        .mockResolvedValueOnce({json:async()=>({ok:true,items:[{id:'known',full_name:'LIVE TEST Known',email:'known@example.test',phone:null}]})})
        .mockResolvedValueOnce({json:async()=>({ok:true,message:'x',data:{id:'card',staff_id:'card',invitation_id:'inv',status:'pending',services_linked:1,schedule_initialized:true}})});
    const dictionary: Record<string,string> = dictionaries[locale];
    render(form);
    fireEvent.change(screen.getByRole('textbox'),{target:{value:'known@example.test'}});
    fireEvent.click(screen.getByRole('button',{name:dictionary['staff.new.search.button']}));
    fireEvent.click(await screen.findByRole('radio'));
    fireEvent.click(screen.getByRole('button',{name:dictionary['staff.new.link.submit']}));
    await waitFor(()=>expect(created).toHaveBeenCalledWith({
        id:'card',
        title:dictionary['staff.new.invitation.sent'].replace('{name}','LIVE TEST Known'),
        text:dictionary['staff.new.invitation.sentText'],
        setup:expect.objectContaining({services_linked:1,schedule_initialized:true}),
    }));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({user_id:'known',branch_id:'branch',is_active:true,service_ids:['cut']});
});

test('the words of the server are shown, not its codes, and a person already in the team is not an error', async () => {
    mockLocale='ru';
    fetchMock.mockResolvedValueOnce({json:async()=>({ok:false,error:'rate_limit',message:'Слишком много запросов. Подождите минуту.'})});
    render(form);
    fireEvent.change(screen.getByRole('textbox'),{target:{value:'known@example.test'}});
    fireEvent.click(screen.getByRole('button',{name:'Найти'}));
    expect((await screen.findByRole('alert')).textContent).toContain('Слишком много запросов. Подождите минуту.');
    expect(screen.queryByText('rate_limit')).toBeNull();

    fetchMock.mockResolvedValueOnce({json:async()=>({ok:true,items:[{id:'known',full_name:'LIVE TEST Known',email:null,phone:null}]})});
    fireEvent.click(screen.getByRole('button',{name:'Найти'}));
    await screen.findByText('LIVE TEST Known');
    fetchMock.mockResolvedValueOnce({json:async()=>({ok:false,error:'conflict',message:'Этого человека уже пригласили в другой филиал.'})});
    fireEvent.click(screen.getByRole('button',{name:'Отправить приглашение'}));
    expect((await screen.findByRole('alert')).textContent).toContain('Этого человека уже пригласили в другой филиал.');

    fetchMock.mockResolvedValueOnce({json:async()=>({ok:true,data:{id:'card',status:'already_staff'}})});
    fireEvent.click(screen.getByRole('button',{name:'Отправить приглашение'}));
    expect(await screen.findByText(staffRu['staff.new.invitation.alreadyInTeam'])).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(created).not.toHaveBeenCalled();
});
