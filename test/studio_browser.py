"""Task Studio real-entry browser regression; isolated synthetic guest/accounts."""
import json
import os
import time
from playwright.sync_api import sync_playwright,expect
BASE=os.environ.get('BASE_URL','http://127.0.0.1:4173/')
GUEST='todo.v4.local';ACCOUNT='todo.v4.session'
def data(page,key=GUEST):
    raw=page.evaluate('(key)=>localStorage.getItem(key)',key)
    return json.loads(raw) if raw else None
def nav(page,view):
    if page.locator('#menu').is_visible():page.locator('#menu').click()
    page.locator('#views [data-view="'+view+'"]').click()
def tab(page,name):
    page.locator('#studio-tab-'+name).click();panel=page.locator('#studio-panel-'+name)
    expect(panel).to_be_visible()
    assert panel.inner_text().strip(),name
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+2'),name
    return panel
def add(page,title):
    page.locator('#task-input').fill(title)
    page.locator('#task-form button[type=submit]').click()
def wait_sync(page):
    for _ in range(120):
        x=data(page,ACCOUNT)
        if x and not x.get('dirty') and x.get('version',0)>0:return x
        time.sleep(.15)
    raise AssertionError('Sync did not finish')
def login(page,register=False,copy=False):
    if page.locator('#menu').is_visible():page.locator('#menu').click()
    page.locator('#account-button').click()
    page.locator('#login').fill('fixture_studio')
    page.locator('#password').fill('synthetic-password-123')
    if copy:page.locator('#copy').check()
    page.locator('#auth button[value="'+('register' if register else 'login')+'"]').click()
    expect(page.locator('#session')).to_be_visible(timeout=15000)
    page.locator('#account').get_by_role('button',name='Закрыть').click()
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox'])
    for width in (320,390,1440):
        ctx=browser.new_context(viewport={'width':width,'height':900})
        page=ctx.new_page();errors=[];external=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.on('dialog',lambda d:d.accept())
        ctx.route('https://**/*',lambda route:(external.append(route.request.url),route.abort()))
        page.goto(BASE)
        add(page,'Fixture Alpha завтра #Работа');add(page,'Fixture Beta')
        await_data=data(page)
        alpha=next(t for t in await_data['tasks'] if t['title']=='Fixture Alpha')
        beta=next(t for t in await_data['tasks'] if t['title']=='Fixture Beta')
        assert alpha['deadline'] and alpha['category']=='Работа'
        nav(page,'studio');board=tab(page,'board')
        expect(board.locator('.studio-board-card')).to_have_count(2)
        board.get_by_role('combobox',name='Этап задачи «Fixture Alpha»').select_option('doing')
        assert alpha['id'] in data(page)['studio']['doing']
        page.locator('#undo').click()
        assert alpha['id'] not in data(page)['studio']['doing']
        board.get_by_role('combobox',name='Этап задачи «Fixture Alpha»').select_option('doing')
        board.get_by_role('combobox',name='Этап задачи «Fixture Beta»').select_option('done')
        assert next(t for t in data(page)['tasks'] if t['id']==beta['id'])['completed'] is True
        # Card opens the original editor, not another task.
        board.get_by_role('button',name='Fixture Alpha',exact=True).click()
        expect(page.locator('#edit-title')).to_have_value('Fixture Alpha')
        page.locator('#edit').get_by_role('button',name='Закрыть').click()
        week=tab(page,'week')
        week.locator('form select').select_option(alpha['id'])
        week.locator('form input[type=time]').fill('09:00');week.locator('form input[type=number]').fill('45')
        week.locator('form button[type=submit]').click()
        expect(week.locator('.studio-week-block')).to_have_count(1)
        assert data(page)['studio']['blocks'][0]['taskId']==alpha['id']
        # The same task cannot be double-booked or alter deadlines.
        week.locator('form select').select_option(alpha['id'])
        week.locator('form input[type=time]').fill('09:15')
        week.locator('form input[type=number]').fill('30')
        week.locator('form button[type=submit]').click()
        assert len(data(page)['studio']['blocks'])==1
        assert next(t for t in data(page)['tasks'] if t['id']==alpha['id'])['deadline']==alpha['deadline']
        projects=tab(page,'projects')
        projects.get_by_role('textbox',name='Название проекта').first.fill('Fixture project')
        projects.get_by_role('button',name='Создать',exact=True).click()
        expect(projects.locator('.tsp-detail')).to_contain_text('Fixture project')
        projects.get_by_role('combobox',name='Выберите существующую задачу').first.select_option(alpha['id'])
        projects.get_by_role('button',name='Связать',exact=True).first.click()
        projects.get_by_role('textbox',name='Название этапа').fill('Fixture milestone')
        projects.get_by_role('button',name='Добавить',exact=True).click()
        expect(projects.locator('.tsp-milestone')).to_have_count(1)
        projects.locator('.tsp-milestone input[type=checkbox]').check()
        meta=data(page)['studio']['projects'][0]
        assert meta['taskIds']==[alpha['id']] and meta['milestones'][0]['done']
        templates=tab(page,'templates')
        assert len(data(page)['tasks'])==2
        templates.get_by_role('button',name='Просмотр и применение').first.click()
        templates.get_by_role('combobox',name='Категория всех новых задач').select_option('Работа')
        templates.get_by_role('button',name='Создать задачи',exact=True).click()
        assert len(data(page)['tasks'])>2
        assert len({t['id'] for t in data(page)['tasks']})==len(data(page)['tasks'])
        assert all(t['deadline']=='' for t in data(page)['tasks'] if t['id'] not in (alpha['id'],beta['id']))
        review=tab(page,'review')
        review.get_by_role('checkbox',name='Fixture Alpha',exact=True).check()
        review.get_by_role('button',name='Подтвердить и назначить день').click()
        changed=next(t for t in data(page)['tasks'] if t['id']==alpha['id'])
        assert changed['planned'] and changed['deadline']==alpha['deadline'] and not changed['completed']
        state=data(page)
        # Native view, persisted integrated metadata, and no secret/network side effects.
        nav(page,'all');expect(page.locator('#task-list')).to_contain_text('Fixture Alpha')
        assert data(page)==state
        nav(page,'studio')
        page.locator('#studio-tab-review').press('Home')
        expect(page.locator('#studio-panel-board')).to_be_visible()
        page.locator('#theme-toggle').click()
        expect(page.locator('html')).to_have_attribute('data-theme','dark')
        assert not errors,errors
        assert not external,external
        page.evaluate('navigator.serviceWorker.ready')
        if not page.evaluate('() => Boolean(navigator.serviceWorker.controller)'):page.reload(wait_until='domcontentloaded')
        for _ in range(80):
            if page.evaluate('() => Boolean(navigator.serviceWorker.controller)'):break
            time.sleep(.1)
        else:raise AssertionError('Service worker not controlling app')
        ctx.set_offline(True)
        page.reload(wait_until='domcontentloaded')
        nav(page,'studio');week=tab(page,'week')
        expect(week.locator('.studio-week-block')).to_have_count(1)
        assert data(page)==state and not errors and not external
        ctx.set_offline(False)
        if width==390 and os.environ.get('TEST_SYNC')=='1':
            # Real Node backend: copy guest only after explicit registration option.
            login(page,register=True,copy=True)
            signed=wait_sync(page);assert signed['data']==state
            second=browser.new_context(viewport={'width':390,'height':844})
            second_page=second.new_page();second_page.goto(BASE)
            login(second_page);copy_state=wait_sync(second_page)
            assert copy_state['data']==state
            nav(second_page,'studio');tab(second_page,'projects')
            expect(second_page.locator('#studio-panel-projects')).to_contain_text('Fixture project')
            second.close()
            assert data(page)==state # separate guest workspace remains intact
            print('Actual cross-device Node sync including Studio metadata passed')
        ctx.close()
        print(f'{width}px: original tasks, Kanban+undo, blocks, projects, templates, review, theme, offline passed')
    browser.close()
