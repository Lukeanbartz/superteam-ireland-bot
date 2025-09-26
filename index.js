const { Telegraf } = require('telegraf');
require('dotenv').config();
const config = require('./config.json');
const alertService = require('./services/alerts');
const database = require('./services/database');
const faqService = require('./services/faq');

// Basic console logger for now; can be swapped with pino/winston later
const log = {
    info: (...args) => console.log('[INFO]', ...args),
    error: (...args) => console.error('[ERROR]', ...args),
    warn: (...args) => console.warn('[WARN]', ...args)
};

if (!process.env.BOT_TOKEN) {
    console.error('BOT_TOKEN is not set. Create a .env with BOT_TOKEN=your_token');
    process.exit(1);
}

const bot = new Telegraf(process.env.BOT_TOKEN, { handlerTimeout: 90000 });

// Admins
const adminIds = (process.env.ADMIN_IDS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
    .map(s => Number(s))
    .filter(n => !Number.isNaN(n));

// Helper: Check if message is for bot in groups
function shouldRespond(ctx) {
    const isGroup = ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
    if (!isGroup) return true;
    
    const text = ctx.message?.text || '';
    const botUsername = ctx.botInfo?.username;
    const isMentioned = text.includes(`@${botUsername}`);
    const isReply = ctx.message?.reply_to_message?.from?.id === ctx.botInfo?.id;
    
    return isMentioned || isReply || text.startsWith('/');
}

// Commands
bot.start((ctx) => {
    log.info('Received /start command from user:', ctx.from?.id);
    try {
        ctx.reply(
            config.responses.welcome + '\n\n' +
            'Commands:\n' +
            '/help - Show all commands\n' +
            '/events - Upcoming events\n' +
            '/bounties - Current bounties\n' +
            '/subscribe - Get bounty alerts\n\n' +
            'Ask me questions in plain English!'
        );
        log.info('Sent welcome message successfully');
    } catch (error) {
        log.error('Error sending welcome message:', error);
    }
});

// Startup handled in the IIFE at the bottom; removed duplicate launch

bot.help((ctx) => {
    const isGroup = ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
    const checkInterval = config?.bot?.check_interval_minutes ?? 5;
    const feedRefresh = config?.feeds?.refresh_interval_minutes ?? 15;
    ctx.reply(
        'Superteam Ireland Bot Commands:\n\n' +
        '/start - Welcome message\n' +
        '/help - This help\n' +
        '/events - Show upcoming events\n' +
        '/bounties [filter] - List bounties\n' +
        '/subscribe - Get DM alerts for new bounties\n' +
        '/unsubscribe - Stop alerts\n\n' +
        'Ask questions like:\n' +
        '• "What is Superteam Ireland?"\n' +
        '• "How do I join?"\n' +
        '• "Tell me about Talent Hub Friday"\n\n' +
        (isGroup ? `In groups: mention @${ctx.botInfo.username} or use commands\n\n` : '') +
        'Configuration:\n' +
        `Alert checks: Every ${checkInterval} minutes\n` +
        `Feed refresh: Every ${feedRefresh} minutes`
    );
});

// Utility: whoami (get your Telegram user id and admin status)
bot.command('whoami', (ctx) => {
    const uid = ctx.from?.id;
    const isAdmin = Array.isArray(adminIds) && adminIds.includes(uid);
    ctx.reply(`Your ID: ${uid}\nAdmin: ${isAdmin ? 'yes' : 'no'}`);
});

bot.command('events', (ctx) => {
    const eventsUrl = config?.feeds?.events_url || 'N/A';
    ctx.reply(
        '📅 Upcoming Superteam Ireland Events:\n\n' +
        '🎯 Talent Hub Friday\n' +
        'Every Friday at 6:00 PM GMT\n' +
        'Location: Dublin BuildStation + Online\n' +
        'RSVP: https://lu.ma/superteam-ireland\n\n' +
        '🏗️ BuildStation Workshops\n' +
        'Weekly technical sessions\n' +
        'Location: Dublin BuildStation\n\n' +
        '💡 More events added regularly!\n\n' +
        `Feed URL: ${eventsUrl}`
    );
});

bot.command('bounties', (ctx) => {
    const args = ctx.message.text.replace('/bounties', '').trim();
    const bountiesUrl = config?.feeds?.bounties_url || 'N/A';
    
    const bounties = [
        { title: 'Build Solana DeFi Dashboard', prize: '2,500 USDC', category: 'Development', days: 14 },
        { title: 'Create NFT Marketplace UI', prize: '1,800 USDC', category: 'Design', days: 10 },
        { title: 'Write Solana Tutorial Series', prize: '1,200 USDC', category: 'Content', days: 21 },
        { title: 'Mobile Wallet Integration', prize: '3,000 USDC', category: 'Development', days: 30 }
    ];
    
    let filtered = bounties;
    if (args) {
        filtered = bounties.filter(b => 
            b.title.toLowerCase().includes(args.toLowerCase()) ||
            b.category.toLowerCase().includes(args.toLowerCase())
        );
    }
    
    if (filtered.length === 0) {
        ctx.reply(`No bounties found for "${args}"\n\nTry: development, design, content\nOr use /bounties to see all`);
        return;
    }
    
    const list = filtered.map((b, i) => 
        `${i + 1}. ${b.title}\n   Prize: ${b.prize}\n   Category: ${b.category}\n   Deadline: ${b.days} days\n   Apply: https://example.com/bounty/${i + 1}`
    ).join('\n\n');
    
    ctx.reply(
        `💰 Current Bounties${args ? ` (filtered: ${args})` : ''}:\n\n${list}\n\n` +
        'Use /subscribe for alerts!\n\n' +
        `Feed URL: ${bountiesUrl}`
    );
});

bot.command('subscribe', (ctx) => {
    const userId = ctx.from?.id;
    if (!userId) return;
    const username = ctx.from?.username || '';
    const chatType = ctx.chat?.type || '';

    try {
        database.subscribe(userId, username, chatType);
        const total = database.getSubscriptions().length;
        ctx.reply(
            '✅ Subscribed to bounty alerts!\n\n' +
            `You'll receive notifications when new bounties are posted.\n` +
            `Total subscribers: ${total}\n\n` +
            `Check interval: Every ${config.bot.check_interval_minutes} minutes\n` +
            'Use /unsubscribe to stop.'
        );
    } catch (e) {
        log.error('Failed to subscribe user', userId, e);
        ctx.reply('Sorry, failed to subscribe you. Please try again later.');
    }
});

bot.command('unsubscribe', (ctx) => {
    const userId = ctx.from?.id;
    if (!userId) return;

    try {
        if (!database.isSubscribed(userId)) {
            ctx.reply('You are not subscribed. Use /subscribe to get alerts!');
            return;
        }
        database.unsubscribe(userId);
        ctx.reply('✅ Unsubscribed from bounty alerts.');
    } catch (e) {
        log.error('Failed to unsubscribe user', userId, e);
        ctx.reply('Sorry, failed to unsubscribe you. Please try again later.');
    }
});

// Admin-only: reload FAQs
bot.command('reload_faq', (ctx) => {
    const userId = ctx.from?.id;
    if (!adminIds.includes(userId)) {
        return ctx.reply('This command is restricted.');
    }
    try {
        faqService.reloadFAQs();
        ctx.reply('FAQ reloaded.');
    } catch (e) {
        log.error('Failed to reload FAQ', e);
        ctx.reply('Failed to reload FAQ.');
    }
});

// Natural language handling
bot.on('text', (ctx) => {
    if (!shouldRespond(ctx)) return;
    
    const text = ctx.message?.text;
    if (!text || text.startsWith('/')) return;
    
    const clean = text.replace(/@\w+/g, '').trim();
    const results = faqService.search(clean);

    if (results && results.length > 0) {
        const top = results[0];
        ctx.replyWithMarkdownV2(`*${top.title}*\n\n${top.plainText.substring(0, 600)}...`)
            .catch(() => ctx.reply(top.title + "\n\n" + top.plainText.substring(0, 600) + '...'));
    } else {
        ctx.reply(
            config.responses.no_results + '\n\n' +
            'Try asking about:\n' +
            '• Superteam Ireland\n' +
            '• Talent Hub Friday\n' +
            '• How to join\n' +
            '• Bounties\n' +
            '• BuildStation'
        );
    }
});

// Global error handlers
process.on('unhandledRejection', (err) => {
    log.error('UnhandledRejection:', err);
});
process.on('uncaughtException', (err) => {
    log.error('UncaughtException:', err);
});

bot.catch((err, ctx) => {
    log.error('Bot error for update', ctx.update?.update_id, err);
});

// Launch
(async () => {
    // Init services
    try {
        alertService.init(bot);
    } catch (e) {
        log.warn('Alert service failed to initialize:', e.message);
    }

    try {
        // Ensure polling mode by clearing any webhook
        await bot.telegram.deleteWebhook({ drop_pending_updates: true });
        await bot.launch();

        const me = await bot.telegram.getMe();
        bot.botInfo = me;
        // Register bot commands for Telegram UI and autocompletion
        await bot.telegram.setMyCommands([
            { command: 'start', description: 'Welcome message' },
            { command: 'help', description: 'Show help' },
            { command: 'events', description: 'Upcoming events' },
            { command: 'bounties', description: 'List current bounties' },
            { command: 'subscribe', description: 'Subscribe to bounty alerts' },
            { command: 'unsubscribe', description: 'Unsubscribe from alerts' },
            { command: 'whoami', description: 'Show your Telegram user ID' },
            { command: 'reload_faq', description: 'Admin: reload FAQs' }
        ]);

        // Optional: Set bot profile photo programmatically
        // Uncomment and add your image path if you want to set it via code
        // try {
        //     await bot.telegram.setMyProfilePhoto({ source: './assets/bot-avatar.png' });
        //     log.info('Bot profile photo updated');
        // } catch (e) {
        //     log.warn('Could not set profile photo:', e.message);
        // }
        log.info(`${config.bot?.name || 'Bot'} (@${me.username}) is running in polling mode`);
        log.info(`Alert checks: Every ${config.bot?.check_interval_minutes || 5} minutes`);
        log.info('Configuration file: config.json');
        log.info(`Admin IDs: ${adminIds.length ? adminIds.join(',') : '(none)'}`);
    } catch (err) {
        log.error('Failed to start:', err);
        process.exit(1);
    }
})();

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));