window.Composer = {
    init() {
        const sheet = document.getElementById('advancedSheet');

        document.getElementById('openAdvancedSheetBtn').onclick = () => {
            window.pushNavState('advanced-sheet');
            sheet.classList.add('open');
        };

        document.getElementById('openScheduleQuickBtn').onclick = () => {
            window.pushNavState('advanced-sheet');
            sheet.classList.add('open');
            this.selectSchedulePreset('custom');
        };

        document.getElementById('closeAdvancedSheetBtn').onclick = () => {
            sheet.classList.remove('open');
        };

        document.getElementById('addQuickReplyBtn').onclick = () => {
            window.AppState.composer.buttons.push({ type: 'reply', text: '', url: '' });
            this.renderButtonsEditor();
        };

        document.getElementById('addUrlBtn').onclick = () => {
            window.AppState.composer.buttons.push({ type: 'url', text: '', url: '' });
            this.renderButtonsEditor();
        };

        document.getElementById('addListItemBtn').onclick = () => {
            window.AppState.composer.listItems.push({ title: '', description: '' });
            this.renderListEditor();
        };

        document.querySelectorAll('#schedulePresets .preset-chip').forEach(chip => {
            chip.onclick = () => this.selectSchedulePreset(chip.dataset.sched);
        });

        document.querySelectorAll('#ephemeralPresets .preset-chip').forEach(chip => {
            chip.onclick = () => this.selectEphemeralPreset(chip.dataset.eph);
        });

        document.getElementById('confirmAdvancedSendBtn').onclick = () => {
            this.submitAdvancedMessage();
        };
    },

    selectSchedulePreset(val) {
        window.AppState.composer.schedulePreset = val;
        document.querySelectorAll('#schedulePresets .preset-chip').forEach(c => {
            c.classList.toggle('active', c.dataset.sched === val);
        });
        document.getElementById('customScheduleInput').style.display = val === 'custom' ? 'block' : 'none';
    },

    selectEphemeralPreset(val) {
        window.AppState.composer.ephemeralPreset = val;
        document.querySelectorAll('#ephemeralPresets .preset-chip').forEach(c => {
            c.classList.toggle('active', c.dataset.eph === val);
        });
        document.getElementById('customEphemeralBox').style.display = val === 'custom' ? 'flex' : 'none';
    },

    renderButtonsEditor() {
        const container = document.getElementById('dynamicButtonsList');
        const list = window.AppState.composer.buttons;
        container.innerHTML = list.map((btn, idx) => `
            <div class="dyn-item-card">
                <div class="dyn-item-head">
                    <span>${btn.type === 'url' ? '🔗 زر رابط خارجي' : '⚡ زر رد سريع'} #${idx + 1}</span>
                    <button type="button" class="icon-action" style="width:26px;height:26px;color:#fca5a5;" onclick="window.Composer.removeButton(${idx})">✕</button>
                </div>
                <input type="text" placeholder="نص الزر الظاهر للمستلم" value="${btn.text}" oninput="window.AppState.composer.buttons[${idx}].text = this.value">
                ${btn.type === 'url' ? `<input type="url" dir="ltr" placeholder="https://example.com" value="${btn.url}" oninput="window.AppState.composer.buttons[${idx}].url = this.value">` : ''}
            </div>
        `).join('');
    },

    removeButton(idx) {
        window.AppState.composer.buttons.splice(idx, 1);
        this.renderButtonsEditor();
    },

    renderListEditor() {
        const container = document.getElementById('dynamicListItems');
        const titleInput = document.getElementById('listTitleInput');
        const list = window.AppState.composer.listItems;
        titleInput.style.display = list.length > 0 ? 'block' : 'none';

        container.innerHTML = list.map((item, idx) => `
            <div class="dyn-item-card">
                <div class="dyn-item-head">
                    <span>📋 خيار القائمة #${idx + 1}</span>
                    <button type="button" class="icon-action" style="width:26px;height:26px;color:#fca5a5;" onclick="window.Composer.removeListItem(${idx})">✕</button>
                </div>
                <input type="text" placeholder="عنوان الخيار (مطلوب)" value="${item.title}" oninput="window.AppState.composer.listItems[${idx}].title = this.value">
                <input type="text" placeholder="وصف مختصر أسفل الخيار (اختياري)" value="${item.description}" oninput="window.AppState.composer.listItems[${idx}].description = this.value">
            </div>
        `).join('');
    },

    removeListItem(idx) {
        window.AppState.composer.listItems.splice(idx, 1);
        this.renderListEditor();
    },

    computeScheduleTimestamp() {
        const preset = window.AppState.composer.schedulePreset;
        if (preset === 'now') return null;
        if (preset === 'custom') {
            const val = document.getElementById('customScheduleInput').value;
            return val ? new Date(val).getTime() : null;
        }
        return Date.now() + (Number(preset) * 1000);
    },

    computeEphemeralSeconds() {
        const preset = window.AppState.composer.ephemeralPreset;
        if (preset === '0') return null;
        if (preset === 'custom') {
            const num = Number(document.getElementById('customEphValue').value);
            const unit = Number(document.getElementById('customEphUnit').value);
            return num > 0 ? num * unit : null;
        }
        return Number(preset);
    },

    reset() {
        window.AppState.composer.buttons = [];
        window.AppState.composer.listItems = [];
        document.getElementById('listTitleInput').value = '';
        document.getElementById('customScheduleInput').value = '';
        document.getElementById('customEphValue').value = '';
        this.renderButtonsEditor();
        this.renderListEditor();
        this.selectSchedulePreset('now');
        this.selectEphemeralPreset('0');
    },

    submitAdvancedMessage() {
        const socket = window.AppState.socket;
        const activeJid = window.AppState.activeJid;
        if (!socket || !socket.connected) return alert('التطبيق غير متصل بالسيرفر حالياً');
        if (!activeJid) return alert('افتح محادثة أولاً');

        const textInput = document.getElementById('messageInput');
        const text = textInput.value.trim();
        const validButtons = window.AppState.composer.buttons.filter(b => b.text.trim() !== '');
        const validListItems = window.AppState.composer.listItems.filter(i => i.title.trim() !== '');
        const listTitle = document.getElementById('listTitleInput').value.trim();

        if (!text && validButtons.length === 0 && validListItems.length === 0) {
            return alert('اكتب نص الرسالة أو أضف زراً أو قائمة أولاً');
        }

        const scheduleAt = this.computeScheduleTimestamp();
        const ephemeralSeconds = this.computeEphemeralSeconds();

        socket.emit('send-advanced-message', {
            to: activeJid,
            text: text || 'اختر من الخيارات أدناه:',
            buttons: validButtons,
            listTitle: listTitle || 'القائمة',
            listItems: validListItems,
            ephemeralSeconds,
            scheduleAt
        });

        textInput.value = '';
        this.reset();
        document.getElementById('advancedSheet').classList.remove('open');
    }
};
