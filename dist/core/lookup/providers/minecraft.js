/**
 * Minecraft Java: Mojang's own public API. No key needed. Head renders come
 * from mc-heads.net.
 */
import { UsageError } from '../../errors.js';
import { clean, request } from '../http.js';

const SERVICE = 'Mojang';
const dashed = (id) => id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

async function uuidOf(username) {
    const name = String(username ?? '').trim();
    if (!/^[A-Za-z0-9_]{1,16}$/.test(name))
        throw new UsageError('Minecraft usernames are 1 to 16 letters, numbers or underscores.');
    return request(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(name)}`, { service: SERVICE, notFound: 'No Minecraft Java account has that name.' });
}

export const routes = {
    '/v1/minecraft/uuid': async ({ username }) => {
        const p = await uuidOf(username);
        return { name: p.name, uuid: dashed(p.id), uuid_without_dashes: p.id, avatar: `https://mc-heads.net/avatar/${p.id}/128` };
    },

    '/v1/minecraft/profile': async ({ username }) => {
        const p = await uuidOf(username);
        const profile = await request(`https://sessionserver.mojang.com/session/minecraft/profile/${p.id}`, { service: SERVICE, notFound: 'No Minecraft Java account has that name.' });
        const raw = profile.properties?.find((x) => x.name === 'textures')?.value;
        const textures = raw ? JSON.parse(Buffer.from(raw, 'base64').toString('utf8')).textures ?? {} : {};
        return clean({
            name: profile.name,
            uuid: dashed(profile.id),
            skin_type: textures.SKIN ? (textures.SKIN.metadata?.model === 'slim' ? 'Slim (Alex)' : 'Classic (Steve)') : 'Default',
            skin: textures.SKIN?.url,
            has_cape: Boolean(textures.CAPE),
            cape: textures.CAPE?.url,
            namemc: `https://namemc.com/profile/${profile.id}`,
            avatar: `https://mc-heads.net/avatar/${profile.id}/128`,
        });
    },
};
