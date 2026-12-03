import {
    audienceVisibleTo,
    effectiveServiceAudience,
    isClientAudience,
    otherAudience,
    salonSideFor,
    toBusinessAudience,
} from './audience';

describe('audience split', () => {
    it('accepts only women and men as a client choice', () => {
        expect(isClientAudience('women')).toBe(true);
        expect(isClientAudience('men')).toBe(true);
        expect(isClientAudience('all')).toBe(false);
        expect(isClientAudience(null)).toBe(false);
        expect(otherAudience('women')).toBe('men');
    });

    it('treats an unknown value from an older server as all', () => {
        expect(toBusinessAudience(undefined)).toBe('all');
        expect(toBusinessAudience('kids')).toBe('all');
        expect(toBusinessAudience('men')).toBe('men');
    });

    it('takes the salon side unless the salon is for everyone', () => {
        expect(effectiveServiceAudience('men', 'women')).toBe('men');
        expect(effectiveServiceAudience('all', 'women')).toBe('women');
        expect(effectiveServiceAudience(undefined, undefined)).toBe('all');
    });

    it('shows all and the chosen side, everything without a choice', () => {
        expect(audienceVisibleTo('all', 'men')).toBe(true);
        expect(audienceVisibleTo('men', 'men')).toBe(true);
        expect(audienceVisibleTo('women', 'men')).toBe(false);
        expect(audienceVisibleTo('women', null)).toBe(true);
    });

    it('names the side of a salon that has nothing for the client', () => {
        expect(salonSideFor('men', ['men'], 'women')).toBe('men');
        expect(salonSideFor('all', ['men', 'men'], 'women')).toBe('men');
        expect(salonSideFor('all', ['men', 'all'], 'women')).toBeNull();
        expect(salonSideFor('all', ['women'], 'women')).toBeNull();
        expect(salonSideFor('men', ['men'], null)).toBeNull();
        expect(salonSideFor('all', [], 'women')).toBeNull();
    });
});
