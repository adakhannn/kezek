import { isBookingAskText, isStaffText } from '@/lib/bookingChat/text';

/* WhatsApp without a business code (docs/assistant/WHATSAPP_ASSISTANT.md): only a wish to book starts a conversation. */

test.each(['Здравствуйте, хочу записаться', 'Запишите меня на завтра', 'можно запись на субботу?', 'есть свободное время?', 'Жазылайын дедим эле', 'бош убакыт барбы', 'I want to book a haircut', 'Can I get an appointment'])('«%s» asks for a booking', (text) => {
    expect(isBookingAskText(text)).toBe(true);
});
test.each(['Спасибо за запись', 'Спасибо, записалась', 'отменить запись', 'Хочу перенести запись на завтра', 'cancel my booking', 'рахмат, жазылдым', 'Привет', 'ок', 'bookkeeping', 'опоздаю на запись на 10 минут'])('«%s» stays with the inbox', (text) => {
    expect(isBookingAskText(text)).toBe(false);
});
test.each(['call a staff member', 'I want to speak to a real person', 'talk to the manager', 'Can I speak with someone?', 'Кызматкер менен сүйлөшкүм келет', 'call a person'])('«%s» calls a person', (text) => {
    expect(isStaffText(text)).toBe(true);
});

test.each(['Сотрудник заболел?', 'позвать сотрудника завтра', 'хочу записаться к администратору'])('«%s» does not call a person', (text) => {
    expect(isStaffText(text)).toBe(false);
});
