import { Gallery } from '../../services/gallery';
/** Testa a navegação administrativa e os bloqueios durante operações. */
import { signal } from '@angular/core';
import { DeferBlockState } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { AdminAuth } from '../../services/admin-auth';
import { AdminData } from '../../services/admin-data';
import { Painel } from './painel';

describe('Painel', () => {
  it('requires authorization and emits logout only from the authorized view', () => {
    const authorized = signal(false);
    TestBed.configureTestingModule({ imports: [Painel], providers: [{ provide: AdminAuth, useValue: { authorized, email: () => '<img src=x onerror=alert(1)>' } }] });
    const fixture = TestBed.createComponent(Painel); fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('h1')).toBeNull(); expect(element.querySelector('[role=alert]')).not.toBeNull();
    authorized.set(true); fixture.detectChanges();
    expect(element.querySelector('h1')!.textContent).toBe('Painel');
    expect(element.querySelectorAll('img')).toHaveLength(1);
    expect(element.querySelector('img')!.getAttribute('src')).toBe('images/familia-tx-96.png'); expect(element.textContent).toContain('<img src=x onerror=alert(1)>');
    const emit = jest.fn(); fixture.componentInstance.signOut.subscribe(emit);
    const button = element.querySelector<HTMLButtonElement>('button')!;
    expect(button.textContent).toBe('Logout');
    expect(button.classList.contains('ms-auto')).toBe(true);
    button.click(); expect(emit).toHaveBeenCalledTimes(1);
    fixture.componentRef.setInput('busy', true); fixture.detectChanges(); expect(button.disabled).toBe(true);
    authorized.set(false); fixture.detectChanges(); expect(element.querySelector('button')).toBeNull();
  });
  /** Cria o componente com dependências simuladas para o teste. */
  function setup() {
    const authorized = signal(true);
    const auth = { authorized, email: () => 'admin@example.com', list: jest.fn().mockResolvedValue([]), finance: jest.fn().mockRejectedValue(new Error('offline')) };
    TestBed.configureTestingModule({ imports: [Painel], providers: [{ provide: AdminAuth, useValue: auth }, { provide: AdminData, useValue: auth }, { provide: Gallery, useValue: { load: jest.fn().mockResolvedValue({ albums: [] }) } }] });
    const fixture = TestBed.createComponent(Painel); fixture.detectChanges();
    return { fixture, auth, component: fixture.componentInstance, element: fixture.nativeElement as HTMLElement };
  }
  it('navigates to contacts and pre-reservations without reloading the authenticated page', async () => {
    const { fixture, auth, element } = setup();
    const links = element.querySelectorAll<HTMLAnchorElement>('nav a');
    expect(Array.from(links, link => link.textContent)).toEqual(['Contatos', 'Pré-reservas', 'Financeiro', 'Galeria', 'Recibos']);
    expect(auth.list).not.toHaveBeenCalled();
    expect(element.querySelector('.panel-empty')!.textContent).toContain('Aqui será exibido o resultado');
    expect(element.querySelector('.panel-footer')!.textContent).toContain('Desenvolvido por Alexandre Esteves Alves');
    expect(element.querySelector('.panel-footer')!.textContent).toContain(String(new Date().getFullYear()));
    auth.list.mockResolvedValueOnce([{ id: 'contact', name: 'Cliente', email: 'client@example.com', phone: '11999999999', message: '<img src=x onerror=alert(1)>', createdAt: '2026-10-22T15:00:00Z' }]);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true }); links[0].dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    await fixture.whenStable(); fixture.detectChanges();
    expect(element.querySelector('.panel-empty')).toBeNull();
    expect(element.querySelector('.panel-results #lista-contatos')).not.toBeNull(); expect(links[0].getAttribute('aria-current')).toBe('page');
    expect(element.querySelector('tbody')!.textContent).toContain('<img src=x onerror=alert(1)>'); expect(element.querySelectorAll('img')).toHaveLength(1);
    expect(element.querySelector('img')!.getAttribute('src')).toBe('images/familia-tx-96.png');
    expect(element.querySelector('tbody')!.textContent).toContain('22/10/2026 12:00');
    auth.list.mockResolvedValueOnce([{ id: 'reservation', name: 'Cliente', email: 'client@example.com', phone: '11999999999', startDate: '2026-10-25', endDate: '2026-10-26', startTime: '07:00:00', endTime: '23:00:00', notificationProvider: 'gmail', status: 'pending_payment', createdAt: '2026-10-22T15:00:00Z' }]);
    links[1].click(); await fixture.whenStable(); fixture.detectChanges();
    expect(auth.list).toHaveBeenLastCalledWith('preReservations');
    expect(element.querySelector('#lista-pre-reservas')).not.toBeNull(); expect(element.querySelector('#lista-contatos')).toBeNull();
    expect(element.querySelector('tbody')!.textContent).toContain('25/10/2026 07:00 a 26/10/2026 23:00');
    expect(element.querySelector('tbody')!.textContent).toContain('Aguardando pagamento');
  });
  it('opens the financial view and prevents leaving it during a financial write', async () => {
    const { fixture, auth, component, element } = setup();
    auth.authorized.set(false); component['openFinance'](); expect(component['financeOpen']()).toBe(false);
    auth.authorized.set(true); fixture.componentRef.setInput('busy', true); component['openFinance'](); expect(component['financeOpen']()).toBe(false);
    fixture.componentRef.setInput('busy', false); component['loading'].set(true); component['openFinance'](); expect(component['financeOpen']()).toBe(false);
    component['loading'].set(false);
    element.querySelector<HTMLAnchorElement>('a[href="#financeiro"]')!.click(); fixture.detectChanges();
    for (const block of await fixture.getDeferBlocks()) await block.render(DeferBlockState.Complete);
    await fixture.whenStable(); fixture.detectChanges();
    expect(element.querySelector('app-cash-flow')).not.toBeNull();
    component['financeBusy'].set(true); fixture.detectChanges();
    expect(element.querySelector<HTMLButtonElement>('.panel-logout')!.disabled).toBe(true);
    component['openFinance'](); await component['load']('contacts'); expect(auth.list).not.toHaveBeenCalled();
    component['financeBusy'].set(false); await component['load']('contacts'); fixture.detectChanges();
    expect(element.querySelector('app-cash-flow')).toBeNull();
  });
  it('opens gallery and blocks logout and other views during upload', async () => {
    const { fixture, component, auth, element } = setup();
    component['openGallery']();
    expect(component['galleryOpen']()).toBe(true);
    component['galleryBusy'].set(true); fixture.detectChanges();
    expect(element.querySelector<HTMLButtonElement>('.panel-logout')!.disabled).toBe(true);
    component['openFinance'](); await component['load']('contacts');
    expect(component['financeOpen']()).toBe(false);
    expect(auth.list).not.toHaveBeenCalled();
    component['galleryBusy'].set(false); component['openFinance']();
    expect(component['galleryOpen']()).toBe(false);
    expect(component['financeOpen']()).toBe(true);
  });
  it('keeps the cancelled report out of the panel header', () => {
    const {element,auth}=setup();
    expect(element.querySelector('a[href="#lista-cancelados"]')).toBeNull();
    expect(element.querySelector('a[href="#financeiro"]')).not.toBeNull();
    expect(auth.list).not.toHaveBeenCalled();
  });
  it('shows loading and empty states, blocks overlapping requests and honors logout activity', async () => {
    const { fixture, auth, component, element } = setup();
    fixture.componentRef.setInput('busy', true); await component['load']('contacts'); expect(auth.list).not.toHaveBeenCalled();
    fixture.componentRef.setInput('busy', false);
    let finish!: (rows: []) => void;
    auth.list.mockImplementationOnce(() => new Promise<[]>(resolve => { finish = resolve; }));
    const pending = component['load']('contacts'); fixture.detectChanges();
    expect(element.querySelector('[role=status]')!.textContent).toContain('Carregando');
    expect(element.querySelector('nav a')!.getAttribute('aria-disabled')).toBe('true');
    await component['load']('preReservations'); expect(auth.list).toHaveBeenCalledTimes(1);
    finish([]); await pending; fixture.detectChanges();
    expect(element.querySelector('[role=status]')!.textContent).toContain('Nenhum registro');
    auth.authorized.set(false); await component['load']('contacts'); expect(auth.list).toHaveBeenCalledTimes(1);
  });
  it('clears prior rows on failure and allows retrying without exposing server errors', async () => {
    const { fixture, auth, component, element } = setup();
    auth.list.mockRejectedValueOnce(new Error('private database details'));
    await component['load']('contacts'); fixture.detectChanges();
    expect(element.querySelector('[role=alert]')!.textContent).toContain('Não foi possível carregar');
    expect(element.textContent).not.toContain('private database details');
    expect(element.querySelector('table')).toBeNull();
    await component['load']('contacts'); fixture.detectChanges();
    expect(element.querySelector('[role=alert]')).toBeNull(); expect(element.querySelector('[role=status]')!.textContent).toContain('Nenhum registro');
  });

  it('opens the edit and delete icons and only cancels on confirmation', async () => {
    const { fixture, component, auth, element } = setup();
    const row = {id:'reserva', name:'Cliente', phone:'11999999999', email:'cliente@example.com',
      status:'pending_payment', startDate:'2038-11-02', endDate:'2038-11-02', startTime:'07:00:00',
      endTime:'23:00:00', notificationProvider:'gmail', createdAt:'2026-10-22T15:00:00Z'};
    auth.list.mockResolvedValue([row, {...row, id:'cancelada', status:'cancelled'}]);
    auth.finance.mockResolvedValue({id:row.id});
    await component['load']('preReservations'); fixture.detectChanges();
    const dialog = element.querySelector<HTMLDialogElement>('app-reservation-editor dialog')!;
    dialog.showModal = jest.fn(() => dialog.setAttribute('open',''));
    dialog.close = jest.fn(() => dialog.removeAttribute('open'));
    expect(element.querySelectorAll('tbody button svg')).toHaveLength(2);
    expect(element.querySelector('tbody tr:last-child button')).toBeNull();
    element.querySelector<HTMLButtonElement>('button[title=Alterar]')!.click();
    fixture.detectChanges();
    const phone = dialog.querySelector<HTMLInputElement>('#editor-phone')!;
    expect(phone.value).toBe(row.phone);
    phone.value = '11912345678';
    phone.dispatchEvent(new Event('input'));
    const submit = () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', {cancelable:true}));
    submit();
    await fixture.whenStable(); fixture.detectChanges();
    expect(auth.finance).toHaveBeenCalledWith('save_reservation', {p_id:row.id, p_input:{
      name:row.name, email:row.email, phone:phone.value, startDate:row.startDate, endDate:row.endDate,
    }});
    const remove = () => {element.querySelector<HTMLButtonElement>('button[title=Excluir]')!.click(); fixture.detectChanges();};
    remove();
    dialog.querySelector<HTMLButtonElement>('button[type=button]')!.click();
    fixture.detectChanges();
    expect(auth.finance).toHaveBeenCalledTimes(1);
    remove();
    expect(dialog.textContent).toContain('Cancelados');
    auth.list.mockResolvedValueOnce([{...row,status:'cancelled'}]);
    submit();
    await fixture.whenStable(); fixture.detectChanges();
    expect(auth.finance).toHaveBeenLastCalledWith('delete_reservation',{p_id:row.id});
    expect(auth.list).toHaveBeenCalledTimes(3);
    expect(element.querySelector('tbody button')).toBeNull();
  });
});
